// Importa la conexion compartida con MySQL para consultar y guardar datos del POS.
const conexion = require('../database/db')
// Importa crypto para generar codigos aleatorios unicos de las comandas.
const crypto = require('crypto')
const orderController = require('./orderController')

// Convierte una consulta mysql callback-based en una promesa reutilizable con async/await.
const query = (sql, params = []) => new Promise((resolve, reject) => {
    // Ejecuta SQL reemplazando ! por los parametros recibidos.
    conexion.query(sql, params, (error, results) => error ? reject(error) : resolve(results))
})

// Convierte cualquier importe a numero, lo redondea a dos decimales y devuelve ese resultado.
const decimal = value => Math.round(Number(value || 0) * 100) / 100

// Renderiza la vista POS y entrega al EJS los datos del cajero autenticado.
exports.renderPage = (req, res) => {
    // Genera pos.ejs usando req.user para mostrar el nombre del cajero.
    res.render('pos', { user: req.user, cancellationWindowMinutes: orderController.settings.cancellationWindowMinutes })
}

// Devuelve el catalogo completo con ingredientes y modificadores aplicables a cada producto.
exports.getCatalog = async (req, res) => {
    // Agrupa todas las operaciones de catalogo para convertir fallos en respuestas HTTP.
    try {
        // Consulta todos los productos activos ordenados por categoria y nombre.
        const products = await query(`SELECT p.id,p.name,p.description,
                c.name AS category,p.price,p.requires_preparation,p.active
            FROM productos p
            JOIN categorias_productos c ON c.id=p.category_id
            WHERE p.active=TRUE
              AND c.active=TRUE
            ORDER BY c.name,p.name`)
        // Procesa cada producto para agregarle informacion de receta y extras.
        for (const product of products) {
            // Consulta los ingredientes vinculados al producto y si cada uno es removible.
            product.ingredients = await query(`SELECT i.id,i.name,pi.removable
                FROM ingredientes_productos pi
                JOIN ingredientes i ON i.id=pi.ingredient_id AND i.active=TRUE
                WHERE pi.product_id=? ORDER BY i.name`, [product.id])
            // Consulta los modificadores vinculados y sus precios.
            product.modifiers = await query(`SELECT m.id,m.name,m.price
                FROM adicionales_productos pm
                JOIN adicionales m ON m.id=pm.modifier_id AND m.active=TRUE
                WHERE pm.product_id=? ORDER BY m.name`, [product.id])
        }
        // Responde con exito enviando el catalogo enriquecido a la interfaz.
        return res.json({ products })
    } catch (error) {
        // Registra en consola cualquier falla ocurrida al cargar el catalogo.
        console.error('Error al cargar catálogo POS:', error)
        // Responde HTTP 500 sin exponer detalles internos al navegador.
        return res.status(500).json({ error: 'No se pudo cargar el menú del restaurante.' })
    }
}

// Valida un pedido, aplica reglas de receta y registra una comanda liquidada en una transaccion.
exports.createOrder = async (req, res) => {
    // Extrae el cuerpo recibido y utiliza un objeto vacio si no existe.
    const body = req.body || {}
    
    // Convierte el numero de mesa recibido en tipo numerico.
    const tableNumber = Number(body.tableNumber)

    // Convierte el cliente a texto, elimina espacios extremos y conserva el nombre.
    const customerName = String(body.customerName || '').trim()

    // Convierte el metodo de pago a texto sin modificar su contenido.
    const paymentMethod = String(body.paymentMethod || '')

    // Convierte y redondea el monto entregado por el cajero.
    const amountPaid = decimal(body.amountPaid)

    // Usa la lista enviada o una lista vacia si no es un arreglo valido.
    const items = Array.isArray(body.items) ? body.items : []

    // Comprueba mesa entre 1 y 999 y exige un nombre de cliente valido y breve.
    if (!Number.isInteger(tableNumber) || tableNumber < 1 || tableNumber > 999 || !customerName || customerName.length > 120) {
        // Devuelve HTTP 400 con el mensaje especifico de datos obligatorios.
        return res.status(400).json({ error: 'Captura el número de mesa y el nombre del cliente.' })
    }
    // Impide comandas vacias y limita cada pedido a 50 lineas distintas.
    if (!items.length || items.length > 50) {
        // Devuelve HTTP 400 indicando que debe existir al menos un producto valido.
        return res.status(400).json({ error: 'Agrega al menos un producto a la comanda.' })
    }
    // Comprueba que el metodo pertenezca a uno de los tres valores admitidos.
    if (!['efectivo','tarjeta','transferencia'].includes(paymentMethod)) {
        // Devuelve HTTP 400 si el metodo enviado no esta permitido.
        return res.status(400).json({ error: 'Selecciona un método de pago valido.' })
    }
    // Comprueba que el pago sea numerico, finito y no negativo.
    if (!Number.isFinite(amountPaid) || amountPaid < 0) {
        // Devuelve HTTP 400 si el monto recibido no puede procesarse.
        return res.status(400).json({ error: 'Ingresa un monto de pago valido.' })
    }

    // Inicia una transaccion MySQL para guardar encabezado y detalles de forma conjunta.
    conexion.beginTransaction(async transactionError => {
        // Comprueba si MySQL no pudo iniciar la transaccion.
        if (transactionError) return res.status(500).json({ error: 'No se pudo iniciar el pedido.' })
        // Agrupa las consultas que pueden fallar para revertir la transaccion.
        try {
            // Mantiene el total calculado desde cero mientras se revisan las lineas.
            let total = 0
            // Guarda temporalmente las lineas ya validadas antes de insertar.
            const validatedItems = []

            // Itera una por una todas las lineas enviadas desde el carrito.
            for (const rawItem of items) {
                // Convierte el ID de producto y la cantidad solicitada a numeros.
                const productId = Number(rawItem.productId)
                const quantity = Number(rawItem.quantity)
                // Verifica que ambos sean enteros y que la cantidad este entre uno y noventa y nueve.
                if (!Number.isInteger(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
                    // Genera un error HTTP 400 si algun dato de linea es invalido.
                    throw Object.assign(new Error('Cantidad o producto inválido.'), { status: 400 })
                }

                // Busca el producto activo y recupera su precio vigente.
                const productRows = await query('SELECT id,name,price,requires_preparation FROM productos WHERE id=? AND active=TRUE LIMIT 1', [productId])
                // Rechaza una linea si el producto fue eliminado o desactivado.
                if (!productRows.length) throw Object.assign(
                    new Error('Uno de los productos ya no está disponible. Actualiza el catálogo e intenta nuevamente.'),
                    { status: 409, code: 'CATALOG_PRODUCT_UNAVAILABLE', unavailableProductIds: [productId] }
                )
                // Conserva unicamente el primer producto encontrado.
                const product = productRows[0]

                // Consulta los ingredientes definidos en la receta del producto.
                const recipe = await query(`SELECT i.id,i.name,pi.removable FROM ingredientes_productos pi
                    JOIN ingredientes i ON i.id=pi.ingredient_id AND i.active=TRUE WHERE pi.product_id=?`, [productId])
                // Elimina exclusiones duplicadas y convierte cada ID recibido en entero.
                const excludedIds = [...new Set((Array.isArray(rawItem.excludedIngredientIds) ? rawItem.excludedIngredientIds : []).map(Number))]
                // Mantiene la lista de exclusiones que hayan sido validadas.
                const exclusions = []
                // Revisa cada ID solicitado para excluir de la linea.
                for (const ingredientId of excludedIds) {
                    // Rechaza IDs que no sean enteros.
                    if (!Number.isInteger(ingredientId)) throw Object.assign(new Error('Ingrediente excluido inválido.'), { status: 400 })
                    // Busca en la receta si el producto contiene ese ingrediente.
                    const ingredient = recipe.find(row => Number(row.id) === ingredientId)
                    // Rechaza intentos de excluir ingredientes que no pertenecen al producto.
                    if (!ingredient) throw Object.assign(new Error('El producto no contiene ese ingrediente.'), { status: 400 })
                    // Rechaza ingredientes marcados con removable igual a cero o falso.
                    if (!ingredient.removable) throw Object.assign(new Error(`No se puede excluir el ingrediente no movible: ${ingredient.name}.`), { status: 400 })
                    // Agrega la exclusion validada a la lista que se guardara.
                    exclusions.push(ingredient)
                }

                // Consulta exclusivamente los modificadores vinculados al producto.
                const availableModifiers = await query(`SELECT m.id,m.name,m.price FROM adicionales_productos pm
                    JOIN adicionales m ON m.id=pm.modifier_id AND m.active=TRUE WHERE pm.product_id=?`, [productId])
                // Elimina IDs duplicados y convierte los modificadores recibidos en enteros.
                const modifierIds = [...new Set((Array.isArray(rawItem.modifierIds) ? rawItem.modifierIds : []).map(Number))]
                // Mantiene los modificadores validos que si seran cobrados.
                const modifiers = []
                // Revisa cada modificador solicitado para el producto.
                for (const modifierId of modifierIds) {
                    // Busca el modificador en la lista disponible de ese producto.
                    const modifier = availableModifiers.find(row => Number(row.id) === modifierId)
                    // Rechaza extras que no aplican al producto seleccionado.
                    if (!modifier) throw Object.assign(new Error('El modificador seleccionado no aplica al producto.'), { status: 400 })
                    // Agrega el modificador valido a la linea actual.
                    modifiers.push(modifier)
                }

                // Calcula el precio unitario sumando el producto base y todos los extras seleccionados.
                const unitPrice = decimal(Number(product.price) + modifiers.reduce((sum, modifier) => sum + Number(modifier.price), 0))
                // Calcula el subtotal multiplicando precio unitario por cantidad y redondeandolo.
                const subtotal = decimal(unitPrice * quantity)
                // Suma el subtotal validado al total general del pedido.
                total += subtotal
                // Guarda la linea validada en memoria para insertarla despues.
                const notes = typeof rawItem.notes === 'string' ? rawItem.notes.trim() : ''
                if (notes.length > 500) throw Object.assign(new Error('Las notas de cada platillo no pueden exceder 500 caracteres.'), { status: 400 })
                const fixedIngredients = recipe.filter(row => !row.removable)
                const addedMovableIngredients = recipe.filter(row =>
                    row.removable && !excludedIds.includes(Number(row.id))
                )
                const consumedIngredients = [...fixedIngredients, ...addedMovableIngredients]
                    .filter((ingredient, index, rows) =>
                        rows.findIndex(row => Number(row.id) === Number(ingredient.id)) === index
                    )
                validatedItems.push({ productId, product, quantity, unitPrice, subtotal, exclusions, modifiers, consumedIngredients, notes })
            }

            // Redondea nuevamente el total acumulado antes de comparar el pago.
            total = decimal(total)
            // Compara el monto recibido contra el total calculado.
            if (amountPaid < total) {
                // Rechaza el pedido y muestra cuanto falta por liquidar.
                throw Object.assign(new Error(`El pago es insuficiente. Total a liquidar: $${total.toFixed(2)}.`), { status: 400 })
            }

            // Acumula los ingredientes fijos consumidos por todas las partidas.
            const ingredientConsumption = new Map()
            for (const item of validatedItems) {
                for (const ingredient of item.consumedIngredients) {
                    const key = Number(ingredient.id)
                    ingredientConsumption.set(key, (ingredientConsumption.get(key) || 0) + item.quantity)
                }
            }

            // Bloquea y valida el inventario antes de crear la comanda.
            for (const [ingredientId, requiredQuantity] of ingredientConsumption.entries()) {
                const stockRows = await query(
                    'SELECT id,name,stock_quantity,unit FROM ingredientes WHERE id=? AND active=TRUE FOR UPDATE',
                    [ingredientId]
                )
                if (!stockRows.length) {
                    throw Object.assign(new Error('Uno de los ingredientes ya no está disponible.'), {
                        status: 409,
                        code: 'INVENTORY_INGREDIENT_UNAVAILABLE'
                    })
                }
                const stock = stockRows[0]
                if (Number(stock.stock_quantity) < requiredQuantity) {
                    throw Object.assign(
                        new Error(`Inventario insuficiente de ${stock.name}. Disponible: ${Number(stock.stock_quantity)} ${stock.unit}.`),
                        { status: 409, code: 'INVENTORY_INSUFFICIENT' }
                    )
                }
            }

            // Reserva el consumo restando las cantidades de inventario dentro de la transacción.
            for (const [ingredientId, requiredQuantity] of ingredientConsumption.entries()) {
                await query(
                    'UPDATE ingredientes SET stock_quantity=stock_quantity-? WHERE id=?',
                    [requiredQuantity, ingredientId]
                )
            }

            // Construye un codigo unico combinando tiempo, letras aleatorias y prefijo POS.
            const orderCode = `POS-${Date.now().toString().slice(-8)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
            // Inserta el encabezado de la comanda independiente con todos los datos principales.
            const orderResult = await query(`INSERT INTO ordenes
                (order_code,cashier_id,table_number,customer_name,payment_method,amount_paid,status,fulfillment_status)
                VALUES (?, ?, ?, ?, ?, ?, 'paid', 'En espera')`,
                [orderCode, req.user.id, tableNumber, customerName, paymentMethod, amountPaid])

            // Conserva el consumo aplicado al pedido para poder revertirlo al cancelar.
            for (const [ingredientId, consumedQuantity] of ingredientConsumption.entries()) {
                await query(`INSERT INTO consumos_inventario_ordenes
                    (order_id,ingredient_id,quantity) VALUES (?, ?, ?)`,
                    [orderResult.insertId, ingredientId, consumedQuantity])
            }

            // Recorre cada linea validada para insertarla como detalle.
            for (const item of validatedItems) {
                // Inserta el producto, cantidad y precios calculados dentro de la misma comanda.
                const itemStatus = item.product.requires_preparation ? 'En espera' : 'Listo para entregar'
                const itemResult = await query(`INSERT INTO detalles_ordenes
                    (order_id,product_id,product_name,quantity,unit_price,customer_notes,requires_preparation,item_status)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    [orderResult.insertId, item.productId, item.product.name, item.quantity, item.unitPrice, item.notes, item.product.requires_preparation, itemStatus])
                // Recorre las exclusiones permitidas de esta linea.
                for (const exclusion of item.exclusions) {
                    // Guarda la exclusion sin restar su costo ni modificar el precio unitario.
                    await query(`INSERT INTO ingredientes_excluidos_orden
                        (order_item_id,ingredient_id,ingredient_name) VALUES (?, ?, ?)`,
                        [itemResult.insertId, exclusion.id, exclusion.name])
                }
                // Recorre los modificadores aplicados a esta linea.
                for (const modifier of item.modifiers) {
                    // Guarda el nombre y precio historico del extra para conservar el detalle cobrado.
                    await query(`INSERT INTO adicionales_detalles_orden
                        (order_item_id,modifier_id,modifier_name,unit_price) VALUES (?, ?, ?, ?)`,
                        [itemResult.insertId, modifier.id, modifier.name, decimal(modifier.price)])
                }
            }

            // Confirma la transaccion o revierte todo si el commit falla.
            conexion.commit(commitError => {
                // Comprueba si MySQL reporto un error al confirmar.
                if (commitError) {
                    // Revierte todas las inserciones y devuelve un error HTTP 500.
                    return conexion.rollback(() => res.status(500).json({ error: 'No se pudo confirmar el pago y la comanda.' }))
                }
                // Responde HTTP 201 con codigo, ID, total y cambio calculado.
                return res.status(201).json({
                    message: 'Pedido pagado y comanda registrada correctamente.',
                    orderCode,
                    orderId: orderResult.insertId,
                    total,
                    change: decimal(amountPaid - total)
                })
            })
        } catch (error) {
            // Registra internamente cualquier error de validacion, consulta o insercion.
            console.error('Error al crear pedido POS:', error)
            // Revierte la transaccion y responde el status conocido o HTTP 500 como respaldo.
            conexion.rollback(() => res.status(error.status || 500).json({
                error: error.status ? error.message : 'No se pudo guardar el pedido.',
                code: error.code,
                unavailableProductIds: error.unavailableProductIds || []
            }))
        }
    })
}

// Carga el panel administrativo con usuarios y todos los datos editables del catálogo POS.
exports.renderAdmin = async (req, res) => {
    try {
        const usuarios = await query('SELECT id,name,email,role FROM usuarios ORDER BY id')
        const catalog = await getAdminCatalogData()
        return res.render('admin', {
            user: req.user,
            users: usuarios,
            registered: req.query.registered === '1',
            passwordUpdated: req.query.passwordUpdated === '1',
            passwordError: req.query.passwordError,
            catalog
        })
    } catch (error) {
        console.error('Error al cargar catálogo administrativo:', error)
        return res.status(500).send('No se pudo cargar el panel administrativo.')
    }
}

// Consulta categorías, productos, ingredientes y modificadores para administración.
const getAdminCatalogData = async () => {
    const categories = await query('SELECT id,name,active FROM categorias_productos ORDER BY name')
    const ingredients = await query(`SELECT id,name,active,stock_quantity,unit,minimum_stock
        FROM ingredientes ORDER BY name`)
    const modifiers = await query('SELECT id,name,price,active FROM adicionales ORDER BY name')
    const products = await query(`SELECT p.id,p.name,p.description,p.category_id,
        c.name AS category,p.price,p.requires_preparation,p.active
        FROM productos p
    JOIN categorias_productos c ON c.id=p.category_id
        ORDER BY p.name`)
    for (const product of products) {
        product.ingredients = await query(`SELECT i.id,i.name,pi.removable,i.active
            FROM ingredientes_productos pi
            JOIN ingredientes i ON i.id=pi.ingredient_id
            WHERE pi.product_id=? ORDER BY i.name`, [product.id])
        product.modifiers = await query(`SELECT m.id,m.name,m.price,m.active
            FROM adicionales_productos pm
            JOIN adicionales m ON m.id=pm.modifier_id
            WHERE pm.product_id=? ORDER BY m.name`, [product.id])
    }
    return { categories, products, ingredients, modifiers }
}

exports.getAdminCatalog = async (req, res) => {
    try {
        return res.json(await getAdminCatalogData())
    } catch (error) {
        console.error('Error al consultar catálogo administrativo:', error)
        return res.status(500).json({ error: 'No se pudo cargar el catálogo.' })
    }
}

// Crea categorías existentes para asegurar categorías válidas en productos.
exports.createCategory = async (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : ''
    if (!name || name.length > 50) return res.status(400).json({ error: 'Captura un nombre de categoría válido.' })
    try {
        await query('INSERT INTO categorias_productos (name,active) VALUES (?,TRUE)', [name])
        return res.status(201).json({ message: 'Categoría creada correctamente.' })
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ya existe una categoría con ese nombre.' })
        console.error('Error al crear categoría:', error)
        return res.status(500).json({ error: 'No se pudo crear la categoría.' })
    }
}

// Registra o actualiza un producto y reemplaza controladamente su receta vinculada.
const saveProduct = async (req, res, productId = null) => {
    const body = req.body || {}
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const description = typeof body.description === 'string' ? body.description.trim() : ''
    const categoryId = Number(body.categoryId)
    const price = decimal(body.price)
    const requiresPreparation = body.requiresPreparation === true || body.requiresPreparation === '1' || body.requiresPreparation === 1
    const active = body.active !== false && body.active !== '0' && body.active !== 0
    const hasRecipeIngredientIds = Array.isArray(body.recipeIngredientIds)
    const recipeIngredientIds = hasRecipeIngredientIds
        ? [...new Set(body.recipeIngredientIds.map(Number))]
        : []
    const fixedIngredientIds = Array.isArray(body.fixedIngredientIds) ? [...new Set(body.fixedIngredientIds.map(Number))] : []
    const movableIngredientIds = Array.isArray(body.movableIngredientIds) ? [...new Set(body.movableIngredientIds.map(Number))] : []
    const modifierIds = Array.isArray(body.modifierIds) ? [...new Set(body.modifierIds.map(Number))] : []

    if (!name || name.length > 120 || !description || description.length > 255 ||
        !Number.isInteger(categoryId) || categoryId < 1 ||
        !Number.isFinite(price) || price < 0) {
        return res.status(400).json({ error: 'Completa nombre, descripción, categoría y precio válido.' })
    }
    try {
        const categories = await query('SELECT id FROM categorias_productos WHERE id=? AND active=TRUE LIMIT 1', [categoryId])
        if (!categories.length) return res.status(400).json({ error: 'Selecciona una categoría existente.' })

        const ingredientIds = hasRecipeIngredientIds
            ? recipeIngredientIds
            : [...new Set([...fixedIngredientIds, ...movableIngredientIds])]
        if ([...ingredientIds, ...fixedIngredientIds, ...movableIngredientIds, ...modifierIds].some(id => !Number.isInteger(id) || id < 1)) {
            return res.status(400).json({ error: 'Existe una receta o modificador inválido.' })
        }
        if (fixedIngredientIds.some(id => movableIngredientIds.includes(id))) {
            return res.status(400).json({ error: 'Un ingrediente no puede ser fijo y movible al mismo tiempo.' })
        }
        if (hasRecipeIngredientIds &&
            [...fixedIngredientIds, ...movableIngredientIds].some(id => !recipeIngredientIds.includes(id))) {
            return res.status(400).json({ error: 'El tipo seleccionado debe pertenecer a un ingrediente incluido en la receta.' })
        }
        if (ingredientIds.length) {
            const ingredients = await query('SELECT id FROM ingredientes WHERE active=TRUE AND id IN (?)', [ingredientIds])
            if (ingredients.length !== ingredientIds.length) return res.status(400).json({ error: 'Uno de los ingredientes ya no está disponible.' })
        }
        if (modifierIds.length) {
            const modifiers = await query('SELECT id FROM adicionales WHERE active=TRUE AND id IN (?)', [modifierIds])
            if (modifiers.length !== modifierIds.length) return res.status(400).json({ error: 'Uno de los modificadores ya no está disponible.' })
        }

        let id = productId
        if (id) {
            const updateResult = await query(`UPDATE productos SET name=?,description=?,category_id=?,price=?,
                requires_preparation=?,active=? WHERE id=?`,
                [name, description, categoryId, price, requiresPreparation, active, id])
            if (!updateResult.affectedRows) return res.status(404).json({ error: 'El producto no existe.' })
        } else {
            const result = await query(`INSERT INTO productos
                (name,description,category_id,price,requires_preparation,active)
                VALUES (?,?,?,?,?,?)`,
                [name, description, categoryId, price, requiresPreparation, active])
            id = result.insertId
        }

        await query('DELETE FROM ingredientes_productos WHERE product_id=?', [id])
        for (const ingredientId of ingredientIds) {
            const removable = movableIngredientIds.includes(ingredientId)
                ? true
                : fixedIngredientIds.includes(ingredientId) ? false : null
            await query('INSERT INTO ingredientes_productos (product_id,ingredient_id,removable) VALUES (?,?,?)',
                [id, ingredientId, removable])
        }
        await query('DELETE FROM adicionales_productos WHERE product_id=?', [id])
        for (const modifierId of modifierIds) {
            await query('INSERT INTO adicionales_productos (product_id,modifier_id) VALUES (?,?)', [id, modifierId])
        }
        return res.status(productId ? 200 : 201).json({ message: productId ? 'Producto actualizado correctamente.' : 'Producto registrado correctamente.', productId: id })
    } catch (error) {
        console.error('Error al guardar producto POS:', error)
        return res.status(500).json({ error: 'No se pudo guardar el producto.' })
    }
}

exports.createProduct = (req, res) => saveProduct(req, res)
exports.updateProduct = (req, res) => {
    const productId = Number(req.params.id)
    if (!Number.isInteger(productId) || productId < 1) {
        return res.status(400).json({ error: 'Identificador de producto inválido.' })
    }
    return saveProduct(req, res, productId)
}

exports.createIngredient = async (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : ''
    const stockQuantity = Number(req.body.stockQuantity)
    const minimumStock = Number(req.body.minimumStock)
    const unit = typeof req.body.unit === 'string' ? req.body.unit.trim() : 'pieza'
    if (!name || name.length > 120) return res.status(400).json({ error: 'Captura un nombre de ingrediente válido.' })
    if (!Number.isInteger(stockQuantity) || stockQuantity < 0 ||
        !Number.isInteger(minimumStock) || minimumStock < 0 ||
        !unit || unit.length > 20) {
        return res.status(400).json({ error: 'Captura cantidades de inventario válidas.' })
    }
    try {
        await query(`INSERT INTO ingredientes
            (name,active,stock_quantity,unit,minimum_stock)
            VALUES (?,TRUE,?,?,?)`,
            [name, stockQuantity, unit, minimumStock])
        return res.status(201).json({ message: 'Ingrediente creado correctamente.' })
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ya existe ese ingrediente.' })
        console.error('Error al crear ingrediente:', error)
        return res.status(500).json({ error: 'No se pudo crear el ingrediente.' })
    }
}

exports.updateIngredientInventory = async (req, res) => {
    const ingredientId = Number(req.params.id)
    const stockQuantity = Number(req.body.stockQuantity)
    const minimumStock = Number(req.body.minimumStock)
    const unit = typeof req.body.unit === 'string' ? req.body.unit.trim() : ''
    if (!Number.isInteger(ingredientId) || ingredientId < 1 ||
        !Number.isInteger(stockQuantity) || stockQuantity < 0 ||
        !Number.isInteger(minimumStock) || minimumStock < 0 ||
        !unit || unit.length > 20) {
        return res.status(400).json({ error: 'Captura cantidades de inventario válidas.' })
    }
    try {
        const result = await query(`UPDATE ingredientes
            SET stock_quantity=?,minimum_stock=?,unit=? WHERE id=?`,
            [stockQuantity, minimumStock, unit, ingredientId])
        if (!result.affectedRows) return res.status(404).json({ error: 'El ingrediente no existe.' })
        return res.json({ message: 'Inventario actualizado correctamente.' })
    } catch (error) {
        console.error('Error al actualizar inventario:', error)
        return res.status(500).json({ error: 'No se pudo actualizar el inventario.' })
    }
}

exports.createModifier = async (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : ''
    const price = decimal(req.body.price)
    if (!name || name.length > 120 || !Number.isFinite(price) || price < 0) {
        return res.status(400).json({ error: 'Captura un nombre y precio válido para el modificador.' })
    }
    try {
        await query('INSERT INTO adicionales (name,price,active) VALUES (?, ?, TRUE)', [name, price])
        return res.status(201).json({ message: 'Modificador creado correctamente.' })
    } catch (error) {
        console.error('Error al crear modificador:', error)
        return res.status(500).json({ error: 'No se pudo crear el modificador.' })
    }
}
