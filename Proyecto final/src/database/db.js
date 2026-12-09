// Carga el paquete mysql2 para crear y administrar la conexion con MySQL.
const mysql = require('mysql2')
// Carga fs para leer los archivos SQL usados al inicializar las migraciones.
const fs = require('fs')
// Carga path para construir rutas compatibles con el sistema operativo.
const path = require('path')
let posSchemaReady = false
const posSchemaReadyCallbacks = []

// Crea una unica conexion reutilizable usando las variables de entorno de la aplicacion.
const connectionConfig = {
    // Establece el servidor o host donde esta ejecutandose MySQL.
    host : process.env.DB_HOST,
    // Establece el usuario con permiso para acceder a la base de datos.
    user : process.env.DB_USER,
    // Establece la contrasena del usuario definida en el entorno.
    password : process.env.DB_PASSWORD,
    // Selecciona la base de datos donde se encuentran las tablas del programa.
    database : process.env.DB_DATABASE
}
const conexion = mysql.createConnection(connectionConfig)
const transactionPool = mysql.createPool({ ...connectionConfig, connectionLimit: 5 })
const queryAsync = (sql, params = []) => new Promise((resolve, reject) => {
    conexion.query(sql, params, (error, results) => error ? reject(error) : resolve(results))
})

conexion.getTransactionConnection = callback => transactionPool.getConnection(callback)

const legacyTableNames = [
    ['users', 'usuarios'],
    ['event_rooms', 'salones_eventos'],
    ['food_items', 'alimentos'],
    ['event_reservations', 'reservas_eventos'],
    ['reservation_foods', 'alimentos_reservas_eventos'],
    ['inflatable_models', 'modelos_brincolines'],
    ['inflatable_units', 'unidades_brincolines'],
    ['inflatable_reservations', 'reservas_brincolines'],
    ['inflatable_reservation_units', 'unidades_reservas_brincolines'],
    ['event_reservation_inflatables', 'brincolines_reservas_eventos'],
    ['inflatable_unit_events', 'historial_unidades_brincolines'],
    ['rental_settings', 'configuracion_rentas'],
    ['reservation_payments', 'pagos_reservas_eventos'],
    ['reservation_guarantees', 'garantias_reservas_eventos'],
    ['guarantee_incidents', 'incidencias_garantias_eventos'],
    ['guarantee_refunds', 'devoluciones_garantias_eventos'],
    ['inflatable_reservation_payments', 'pagos_reservas_brincolines'],
    ['inflatable_reservation_guarantees', 'garantias_reservas_brincolines'],
    ['inflatable_guarantee_incidents', 'incidencias_garantias_brincolines'],
    ['inflatable_guarantee_refunds', 'devoluciones_garantias_brincolines'],
    ['room_maintenance_tasks', 'tareas_mantenimiento_salones'],
    ['inflatable_maintenance_tasks', 'tareas_mantenimiento_brincolines'],
    ['pos_products', 'productos'],
    ['pos_ingredients', 'ingredientes'],
    ['pos_product_ingredients', 'ingredientes_productos'],
    ['pos_modifiers', 'adicionales'],
    ['pos_product_modifiers', 'adicionales_productos'],
    ['pos_categories', 'categorias_productos'],
    ['pos_orders', 'ordenes'],
    ['pos_order_events', 'historial_ordenes'],
    ['pos_order_items', 'detalles_ordenes'],
    ['pos_order_item_exclusions', 'ingredientes_excluidos_orden'],
    ['pos_order_item_modifiers', 'adicionales_detalles_orden'],
    ['pos_order_inventory_consumptions', 'consumos_inventario_ordenes']
]

const renameLegacyTables = callback => {
    conexion.query('SELECT TABLE_NAME FROM information_schema.tables WHERE TABLE_SCHEMA = DATABASE()', (error, rows) => {
        if (error) return callback(error)
        const existingTables = new Set(rows.map(row => String(row.TABLE_NAME).toLowerCase()))
        const conflicts = legacyTableNames.filter(([oldName, newName]) =>
            existingTables.has(oldName) && existingTables.has(newName))
        if (conflicts.length) {
            return callback(new Error(`Existen tablas en inglés y español al mismo tiempo: ${conflicts.map(pair => pair.join(' / ')).join(', ')}.`))
        }
        const renames = legacyTableNames.filter(([oldName, newName]) =>
            existingTables.has(oldName) && !existingTables.has(newName))
        if (!renames.length) return callback(null)
        const statement = `RENAME TABLE ${renames.map(([oldName, newName]) =>
            `\`${oldName}\` TO \`${newName}\``).join(', ')}`
        conexion.query(statement, callback)
    })
}

const getTableColumns = async table => {
    const rows = await queryAsync(`SELECT COLUMN_NAME FROM information_schema.columns
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?`, [table])
    return new Set(rows.map(row => String(row.COLUMN_NAME).toLowerCase()))
}

const dropLegacyColumns = async (table, columns) => {
    const existing = await getTableColumns(table)
    for (const column of columns) {
        if (!existing.has(column.toLowerCase())) continue
        await queryAsync(`ALTER TABLE \`${table}\` DROP COLUMN \`${column}\``)
    }
}

const copyDelimitedValues = async (table, sourceColumn, targetTable, targetIdColumn, targetValueColumn, separator) => {
    const columns = await getTableColumns(table)
    if (!columns.has(sourceColumn.toLowerCase())) return
    const rows = await queryAsync(`SELECT id,\`${sourceColumn}\` AS source_value FROM \`${table}\`
        WHERE \`${sourceColumn}\` IS NOT NULL AND \`${sourceColumn}\`<>''`)
    const values = []
    for (const row of rows) {
        const parts = String(row.source_value).split(separator).map(value => value.trim()).filter(Boolean)
        parts.forEach((value, index) => {
            values.push(targetValueColumn === 'image_url'
                ? [row.id, index + 1, value]
                : [row.id, value])
        })
    }
    if (!values.length) return
    const statement = targetValueColumn === 'image_url'
        ? `INSERT IGNORE INTO \`${targetTable}\` (\`${targetIdColumn}\`,image_order,image_url) VALUES ?`
        : `INSERT IGNORE INTO \`${targetTable}\` (\`${targetIdColumn}\`,\`${targetValueColumn}\`) VALUES ?`
    for (let index = 0; index < values.length; index += 500) {
        await queryAsync(statement, [values.slice(index, index + 500)])
    }
}

const migrateRentalNormalization = async () => {
    const imageColumns = await getTableColumns('imagenes_modelos_brincolines')
    if (imageColumns.has('position') && !imageColumns.has('image_order')) {
        await queryAsync(`ALTER TABLE imagenes_modelos_brincolines
            CHANGE COLUMN position image_order INT UNSIGNED NOT NULL`)
    }
    await copyDelimitedValues('salones_eventos', 'amenities', 'amenidades_salones', 'room_id', 'amenity', /;/)
    await copyDelimitedValues('modelos_brincolines', 'image_urls', 'imagenes_modelos_brincolines', 'model_id', 'image_url', /\r?\n/)
    const sampleAmenities = new Map([
        ['Jardín Primavera', ['Jardín', 'Audio', 'Mobiliario']],
        ['Salón Terracota', ['Climatizado', 'Audio', 'Iluminación']],
        ['Gran Mirador', ['Terraza', 'Pista', 'Estacionamiento']],
        ['Salón Imperial', ['VIP', 'Audio', 'Catering']]
    ])
    for (const [roomName, amenities] of sampleAmenities) {
        const rooms = await queryAsync('SELECT id FROM salones_eventos WHERE name=? LIMIT 1', [roomName])
        if (!rooms.length) continue
        const existing = await queryAsync('SELECT amenity FROM amenidades_salones WHERE room_id=? LIMIT 1', [rooms[0].id])
        if (existing.length) continue
        for (const amenity of amenities) {
            await queryAsync('INSERT IGNORE INTO amenidades_salones (room_id,amenity) VALUES (?,?)', [rooms[0].id, amenity])
        }
    }
    const sampleImages = [
        ['Castillo Arcoíris', 'https://upload.wikimedia.org/wikipedia/commons/0/0b/Bouncy.castle.arp.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original'],
        ['Selva Aventura', 'https://upload.wikimedia.org/wikipedia/commons/7/79/Inflatable_castle_Ice_Palace_Winter_Efteling.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original'],
        ['Perrito Dálmata', 'https://upload.wikimedia.org/wikipedia/commons/2/24/Bouncy_castle_%289785248131%29.jpg']
    ]
    for (const [modelName, imageUrl] of sampleImages) {
        await queryAsync(`INSERT IGNORE INTO imagenes_modelos_brincolines (model_id,image_order,image_url)
            SELECT id,1,? FROM modelos_brincolines WHERE name=?`, [imageUrl, modelName])
    }

    const reservationColumns = await getTableColumns('reservas_eventos')
    if (reservationColumns.has('total_cost')) {
        const rows = await queryAsync(`SELECT r.id,
                ROUND(r.total_cost - (costs.total_cost - costs.adjustment_amount),2) AS adjustment_amount
            FROM reservas_eventos r
            JOIN vista_costos_reservas_eventos costs ON costs.reservation_id=r.id`)
        for (const row of rows) {
            const amount = Number(row.adjustment_amount)
            if (Math.abs(amount) < 0.005) {
                await queryAsync('DELETE FROM ajustes_costos_reservas_eventos WHERE reservation_id=?', [row.id])
            } else {
                await queryAsync(`INSERT INTO ajustes_costos_reservas_eventos (reservation_id,description,amount)
                    VALUES (?,'Ajuste de migración',?)
                    ON DUPLICATE KEY UPDATE description=VALUES(description),amount=VALUES(amount)`, [row.id, amount])
            }
        }
    }

    await dropLegacyColumns('salones_eventos', ['amenities'])
    await dropLegacyColumns('modelos_brincolines', ['image_urls'])
    await dropLegacyColumns('alimentos_reservas_eventos', ['subtotal'])
    await dropLegacyColumns('reservas_brincolines', ['total_price'])
    await dropLegacyColumns('reservas_eventos', [
        'inflatable_cost', 'food_cost', 'total_cost', 'advance_amount', 'remaining_amount'
    ])
    await queryAsync(`INSERT INTO garantias_reservas_eventos (reservation_id,expected_amount)
        SELECT reservation.id,GREATEST(0.01,ROUND(costs.total_cost * (
            SELECT CAST(setting_value AS DECIMAL(5,2)) / 100
            FROM configuracion_rentas WHERE setting_key='reservation_guarantee_percent'
        ),2))
        FROM reservas_eventos reservation
        JOIN vista_costos_reservas_eventos costs ON costs.reservation_id=reservation.id
        ON DUPLICATE KEY UPDATE reservation_id=VALUES(reservation_id)`)
    await queryAsync(`INSERT INTO garantias_reservas_brincolines (reservation_id,expected_amount)
        SELECT reservation.id,GREATEST(0.01,ROUND(costs.total_price * (
            SELECT CAST(setting_value AS DECIMAL(5,2)) / 100
            FROM configuracion_rentas WHERE setting_key='reservation_guarantee_percent'
        ),2))
        FROM reservas_brincolines reservation
        JOIN vista_costos_reservas_brincolines costs ON costs.reservation_id=reservation.id
        WHERE NOT EXISTS (
            SELECT 1 FROM brincolines_reservas_eventos link
            WHERE link.inflatable_reservation_id=reservation.id
        )
        ON DUPLICATE KEY UPDATE reservation_id=VALUES(reservation_id)`)
}

const migratePosNormalization = async () => {
    let columns = await getTableColumns('productos')
    if (!columns.has('category_id')) {
        await queryAsync('ALTER TABLE productos ADD COLUMN category_id INT NULL')
        columns = await getTableColumns('productos')
    }

    const hasLegacyCategory = columns.has('category')
    const products = await queryAsync(`SELECT id,category_id${hasLegacyCategory ? ',category' : ''} FROM productos`)
    for (const product of products) {
        const currentCategory = product.category_id == null
            ? []
            : await queryAsync('SELECT id FROM categorias_productos WHERE id=? LIMIT 1', [product.category_id])
        if (currentCategory.length) continue
        const categoryName = String(hasLegacyCategory ? product.category || '' : '').trim().slice(0, 50) || 'Sin categoría'
        await queryAsync(`INSERT INTO categorias_productos (name,active) VALUES (?,TRUE)
            ON DUPLICATE KEY UPDATE name=VALUES(name)`, [categoryName])
        const categories = await queryAsync('SELECT id FROM categorias_productos WHERE name=? LIMIT 1', [categoryName])
        if (!categories.length) throw new Error(`No se pudo crear la categoría del producto ${product.id}.`)
        await queryAsync('UPDATE productos SET category_id=? WHERE id=?', [categories[0].id, product.id])
    }

    const orderColumns = await getTableColumns('ordenes')
    if (orderColumns.has('total')) {
        const rows = await queryAsync(`SELECT o.id,
                ROUND(o.total-COALESCE(SUM(items.quantity*items.unit_price),0),2) AS adjustment_amount
            FROM ordenes o
            LEFT JOIN detalles_ordenes items ON items.order_id=o.id
            GROUP BY o.id,o.total`)
        for (const row of rows) {
            const amount = Number(row.adjustment_amount)
            if (Math.abs(amount) < 0.005) {
                await queryAsync('DELETE FROM ajustes_totales_ordenes WHERE order_id=?', [row.id])
            } else {
                await queryAsync(`INSERT INTO ajustes_totales_ordenes (order_id,amount) VALUES (?,?)
                    ON DUPLICATE KEY UPDATE amount=VALUES(amount)`, [row.id, amount])
            }
        }
    }

    await dropLegacyColumns('productos', ['category'])
    await dropLegacyColumns('detalles_ordenes', ['subtotal'])
    await dropLegacyColumns('ordenes', ['total'])
    const categoryColumn = await queryAsync(`SELECT IS_NULLABLE FROM information_schema.columns
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='productos' AND COLUMN_NAME='category_id'`)
    if (categoryColumn.length && categoryColumn[0].IS_NULLABLE === 'YES') {
        await queryAsync('ALTER TABLE productos MODIFY category_id INT NOT NULL')
    }
    const foreignKeys = await queryAsync(`SELECT CONSTRAINT_NAME FROM information_schema.key_column_usage
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='productos' AND COLUMN_NAME='category_id'
          AND REFERENCED_TABLE_NAME='categorias_productos'`)
    if (!foreignKeys.length) {
        await queryAsync(`ALTER TABLE productos ADD CONSTRAINT fk_productos_categoria
            FOREIGN KEY (category_id) REFERENCES categorias_productos(id)`)
    }
}

// Permite que los monitores esperen a que termine la migracion del esquema POS.
conexion.whenPosSchemaReady = callback => {
    if (posSchemaReady) return callback()
    posSchemaReadyCallbacks.push(callback)
}

// Solicita al objeto de conexion abrir la conexion con MySQL.
conexion.connect((error)=>{
    // Comprueba si ocurrio un error durante la apertura de la conexion.
    if(error){
        // Informa en consola el motivo exacto de la falla.
        console.log('Error de Conexion con BD: '+error)
        // Detiene el callback porque no puede iniciarse el esquema sin conexion.
        return
    }
    // Confirma en consola que MySQL quedo conectado correctamente.
    console.log('Base de datos Conectada')
    // Renombra las tablas existentes antes de crear o actualizar el esquema en español.
    renameLegacyTables(renameError => {
        if (renameError) {
            console.error('Error al renombrar las tablas de la base de datos:', renameError.message)
            return
        }
        // Inicializa el esquema consolidado de la aplicacion.
        initializeDatabaseSchema()
    })
})

const splitSqlStatements = sql => {
    const statements = []
    let current = ''
    let quote = null
    let lineComment = false
    let blockComment = false
    for (let index = 0; index < sql.length; index += 1) {
        const character = sql[index]
        if (lineComment) {
            if (character === '\n') {
                lineComment = false
                current += character
            }
            continue
        }
        if (blockComment) {
            if (character === '*' && sql[index + 1] === '/') {
                blockComment = false
                index += 1
                current += ' '
            } else if (character === '\n') {
                current += character
            }
            continue
        }
        if (quote) {
            current += character
            if (character === '\\' && quote !== '`' && index + 1 < sql.length) {
                current += sql[++index]
            } else if (character === quote) {
                if (sql[index + 1] === quote) current += sql[++index]
                else quote = null
            }
            continue
        }
        if (character === '-' && sql[index + 1] === '-' && /\s/.test(sql[index + 2] || '')) {
            lineComment = true
            index += 1
            continue
        }
        if (character === '#') {
            lineComment = true
            continue
        }
        if (character === '/' && sql[index + 1] === '*') {
            blockComment = true
            index += 1
            continue
        }
        if (character === "'" || character === '"' || character === '`') {
            quote = character
            current += character
            continue
        }
        if (character === ';' && !quote) {
            if (current.trim()) statements.push(current.trim())
            current = ''
        } else {
            current += character
        }
    }
    if (current.trim()) statements.push(current.trim())
    return statements
}

const initializeDatabaseSchema = () => {
    const migration = fs.readFileSync(path.join(__dirname, 'db_snacks_and events.sql'), 'utf8')
    const statements = splitSqlStatements(migration)
    const finish = () => {
        posSchemaReady = true
        for (const callback of posSchemaReadyCallbacks) callback()
        posSchemaReadyCallbacks.length = 0
        console.log('Esquemas de renta de salones y POS listos')
    }
    const runDataMigrations = () => {
        migrateRentalNormalization()
            .then(() => {
                migratePosNormalization()
                    .then(finish)
                    .catch(error => console.error('Error al normalizar datos POS:', error.message))
            })
            .catch(error => console.error('Error al normalizar datos de renta:', error.message))
    }
    const execute = (index = 0) => {
        if (index >= statements.length) {
            return runDataMigrations()
        }
        conexion.query(statements[index], migrationError => {
            if (migrationError) {
                if (migrationError.code === 'ER_DUP_FIELDNAME') return execute(index + 1)
                console.error('Error al inicializar el esquema de la base de datos:', migrationError.message)
                return
            }
            execute(index + 1)
        })
    }
    execute()
}

// Exporta la conexion para que controladores y rutas puedan ejecutar consultas.
module.exports= conexion
