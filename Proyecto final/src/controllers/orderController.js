// Carga la conexion a la base.
const conexion = require('../database/db')

// Define la consulta SQL reutilizable.
const query = (sql, params = []) => new Promise((resolve, reject) => {

    conexion.query(sql, params, (error, results) => error ? reject(error) : resolve(results))

})

// Valida tiempos de configuracion.
const configuredMinutes = (name, fallback) => {

    if (process.env[name] === undefined) return fallback

    const value = Number(process.env[name])

    if (Number.isInteger(value) && value > 0) return value
    // Lanza un error de validacion.
    throw new Error(`${name} debe ser un entero positivo.`)

}

// Define el tiempo limite para entregar.
const READY_TIMEOUT_MINUTES = configuredMinutes('ORDER_READY_TIMEOUT_MINUTES', 10)
// Define el tiempo limite para cancelar.
const CANCELLATION_WINDOW_MINUTES = configuredMinutes('ORDER_CANCELLATION_WINDOW_MINUTES', 10)

// Registra eventos de una comanda.
const recordEvent = (orderId, eventType, message) => query(

    'INSERT INTO historial_ordenes (order_id,event_type,message) VALUES (?,?,?)',

    [orderId, eventType, message]

)

// Muestra la pagina de recepcion.
exports.renderReception = (req, res) => res.render('recepción', { user: req.user })

// Consulta la lista de comandas.
exports.listOrders = async (req, res) => {

    try {

        const history = req.query.history === '1'

        const requestedPage = Number.parseInt(req.query.page, 10)

        const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1

        const pageSize = 25

        const offset = (page - 1) * pageSize

        const kitchenFilter = req.user.role === 'cocina'

            ? ' AND EXISTS (SELECT 1 FROM detalles_ordenes kitchen_item WHERE kitchen_item.order_id=ordenes.id AND kitchen_item.requires_preparation=TRUE)'

            : ''

        const orders = history

            ? await query(`SELECT ordenes.id,order_code,table_number,customer_name,totals.total,fulfillment_status,created_at,ready_at,
                    COALESCE((SELECT MAX(e.created_at) FROM historial_ordenes e WHERE e.order_id=ordenes.id AND e.event_type='entregado'),ready_at,created_at) AS delivered_at,
                    FALSE AS can_cancel
                FROM ordenes
                JOIN vista_totales_ordenes totals ON totals.order_id=ordenes.id
                WHERE status='paid' AND fulfillment_status IN ('Entregado','No entregado')${kitchenFilter}
                ORDER BY delivered_at DESC,id DESC
                LIMIT ? OFFSET ?`, [pageSize, offset])

            : await query(`SELECT ordenes.id,order_code,table_number,customer_name,totals.total,fulfillment_status,created_at,ready_at,
                    created_at >= DATE_SUB(NOW(), INTERVAL ${CANCELLATION_WINDOW_MINUTES} MINUTE)
                    AND NOT EXISTS (SELECT 1 FROM detalles_ordenes WHERE order_id=ordenes.id AND item_status='Entregado') AS can_cancel
                FROM ordenes
                JOIN vista_totales_ordenes totals ON totals.order_id=ordenes.id
                WHERE status='paid' AND created_at >= DATE_SUB(NOW(), INTERVAL 1 DAY)
                ORDER BY CASE WHEN fulfillment_status IN ('Entregado','No entregado') THEN 1 ELSE 0 END ASC,
                    created_at DESC,id DESC`)

        if (!orders.length) {

            if (!history) return res.json({ orders: [], cancellationWindowMinutes: CANCELLATION_WINDOW_MINUTES })

            const countRows = await query(`SELECT COUNT(*) AS total FROM ordenes
                WHERE status='paid' AND fulfillment_status IN ('Entregado','No entregado')${kitchenFilter}`)

            return res.json({

                orders: [],

                page,

                pageSize,

                total: Number(countRows[0].total),

                hasMore: false

            })

        }


        const orderIds = orders.map(order => order.id)

        const items = await query(`SELECT oi.id,oi.order_id,oi.quantity,oi.quantity*oi.unit_price AS subtotal,oi.customer_notes,oi.requires_preparation,oi.item_status,
            COALESCE(oi.product_name,p.name) AS product_name
            FROM detalles_ordenes oi
            JOIN productos p ON p.id=oi.product_id
            WHERE oi.order_id IN (?) ORDER BY oi.id ASC`, [orderIds])

        const itemIds = items.map(item => item.id)

        const exclusions = itemIds.length

            ? await query('SELECT order_item_id,ingredient_name FROM ingredientes_excluidos_orden WHERE order_item_id IN (?) ORDER BY ingredient_name', [itemIds])

            : []

        const modifiers = itemIds.length

            ? await query('SELECT order_item_id,modifier_name FROM adicionales_detalles_orden WHERE order_item_id IN (?) ORDER BY modifier_name', [itemIds])

            : []

        const alerts = await query(`SELECT e.order_id,e.message,e.created_at
            FROM historial_ordenes e
            JOIN ordenes o ON o.id=e.order_id
            WHERE e.event_type='alerta_no_entregado' AND o.id IN (?)`, [orderIds])


        const itemsByOrder = new Map(orders.map(order => [String(order.id), []]))

        const exclusionsByItem = new Map()

        const modifiersByItem = new Map()

        for (const row of exclusions) {

            const key = String(row.order_item_id)

            if (!exclusionsByItem.has(key)) exclusionsByItem.set(key, [])

            exclusionsByItem.get(key).push(row.ingredient_name)

        }

        for (const row of modifiers) {

            const key = String(row.order_item_id)

            if (!modifiersByItem.has(key)) modifiersByItem.set(key, [])

            modifiersByItem.get(key).push(row.modifier_name)

        }

        for (const item of items) {

            item.exclusions = exclusionsByItem.get(String(item.id)) || []

            item.modifiers = modifiersByItem.get(String(item.id)) || []

            itemsByOrder.get(String(item.order_id)).push(item)

        }

        const alertByOrder = new Map(alerts.map(alert => [String(alert.order_id), alert]))

        for (const order of orders) {

            order.items = itemsByOrder.get(String(order.id))

            order.alert = alertByOrder.get(String(order.id)) || null

        }


        if (history) {

            const countRows = await query(`SELECT COUNT(*) AS total FROM ordenes
                WHERE status='paid' AND fulfillment_status IN ('Entregado','No entregado')${kitchenFilter}`)

            const total = Number(countRows[0].total)

            return res.json({

                orders,

                page,

                pageSize,

                total,

                hasMore: offset + orders.length < total

            })

        }

        return res.json({ orders, cancellationWindowMinutes: CANCELLATION_WINDOW_MINUTES })

    } catch (error) {

        console.error('Error al consultar comandas:', error)

        return res.status(500).json({ error: 'No se pudieron cargar las comandas.' })

    }

}

// Permite iniciar la preparacion.
exports.startPreparation = async (req, res) => {

    if (req.user.role !== 'cocina') return res.sendStatus(403)

    const orderId = Number(req.params.id)

    if (!Number.isSafeInteger(orderId) || orderId < 1) return res.status(400).json({ error: 'Comanda inválida.' })


    try {

        const result = await query(`UPDATE ordenes SET fulfillment_status='En preparación'
            WHERE id=? AND status='paid' AND fulfillment_status='En espera'
            AND EXISTS (SELECT 1 FROM detalles_ordenes WHERE order_id=? AND requires_preparation=TRUE)`,

        [orderId, orderId])

        if (!result.affectedRows) return res.status(409).json({ error: 'La comanda ya no está en espera o no requiere cocina.' })

        await recordEvent(orderId, 'iniciar_preparacion', 'La cocina inició la preparación de la comanda.')

        return res.json({ message: 'Comanda en preparación.' })

    } catch (error) {

        console.error('Error al iniciar preparación de comanda:', error)

        return res.status(500).json({ error: 'No se pudo actualizar la comanda.' })

    }

}

// Marca una comanda como lista.
exports.markReady = async (req, res) => {

    if (req.user.role !== 'cocina') return res.sendStatus(403)

    const orderId = Number(req.params.id)

    if (!Number.isSafeInteger(orderId) || orderId < 1) return res.status(400).json({ error: 'Comanda inválida.' })


    try {

        const result = await query(`UPDATE ordenes SET fulfillment_status='Listo para entregar',ready_at=NOW()
            WHERE id=? AND status='paid' AND fulfillment_status IN ('En espera','En preparación')
            AND EXISTS (SELECT 1 FROM detalles_ordenes WHERE order_id=? AND requires_preparation=TRUE)`,

        [orderId, orderId])

        if (!result.affectedRows) return res.status(409).json({ error: 'La comanda no puede marcarse como lista.' })

        await recordEvent(orderId, 'listo_para_entregar', 'La cocina marcó la comanda lista para entrega.')

        return res.json({ message: 'La comanda está lista para entregar.' })

    } catch (error) {

        console.error('Error al marcar comanda lista:', error)

        return res.status(500).json({ error: 'No se pudo actualizar la comanda.' })

    }

}

// Marca una comanda como entregada.
exports.markDelivered = async (req, res) => {

    if (req.user.role !== 'expeditor') return res.sendStatus(403)

    const orderId = Number(req.params.id)

    if (!Number.isSafeInteger(orderId) || orderId < 1) return res.status(400).json({ error: 'Comanda inválida.' })


    try {

        const result = await query(`UPDATE ordenes SET fulfillment_status='Entregado'
            WHERE id=? AND status='paid' AND fulfillment_status='Listo para entregar'`,

        [orderId])

        if (!result.affectedRows) return res.status(409).json({ error: 'Solo se pueden entregar comandas listas para entregar.' })

        await query(`UPDATE detalles_ordenes SET item_status='Entregado'
            WHERE order_id=? AND requires_preparation=TRUE AND item_status<>'Entregado'`, [orderId])

        await recordEvent(orderId, 'entregado', 'El personal de recepción entregó la comanda.')

        return res.json({ message: 'Comanda entregada.' })

    } catch (error) {

        console.error('Error al entregar comanda:', error)

        return res.status(500).json({ error: 'No se pudo registrar la entrega.' })

    }

}

// Entrega un producto inmediato.
exports.deliverImmediateItem = async (req, res) => {

    if (req.user.role !== 'cajero') return res.sendStatus(403)

    const orderId = Number(req.params.id)

    const itemId = Number(req.params.itemId)

    if (!Number.isSafeInteger(orderId) || orderId < 1 || !Number.isSafeInteger(itemId) || itemId < 1) {

        return res.status(400).json({ error: 'Comanda o producto inválido.' })

    }


    try {

        const result = await query(`UPDATE detalles_ordenes
            SET item_status='Entregado'
            WHERE id=? AND order_id=? AND requires_preparation=FALSE AND item_status='Listo para entregar'
            AND EXISTS (SELECT 1 FROM ordenes o WHERE o.id=? AND o.status='paid')`,

        [itemId, orderId, orderId])

        if (!result.affectedRows) return res.status(409).json({ error: 'El producto no está disponible para entrega inmediata.' })

        const remaining = await query(`SELECT COUNT(*) AS pending
            FROM detalles_ordenes WHERE order_id=? AND item_status<>'Entregado'`, [orderId])

        const kitchenItems = await query(`SELECT COUNT(*) AS total
            FROM detalles_ordenes WHERE order_id=? AND requires_preparation=TRUE`, [orderId])

        if (Number(remaining[0].pending) === 0 && Number(kitchenItems[0].total) === 0) {

            const completion = await query(`UPDATE ordenes SET fulfillment_status='Entregado'
                WHERE id=? AND status='paid' AND fulfillment_status='En espera'`, [orderId])

            if (completion.affectedRows) await recordEvent(orderId, 'entregado', 'Los productos de entrega inmediata fueron entregados en caja.')

        }

        return res.json({ message: 'Producto marcado como entregado.' })

    } catch (error) {

        console.error('Error al entregar producto inmediato:', error)

        return res.status(500).json({ error: 'No se pudo registrar la entrega del producto.' })

    }

}

// Cancela una comanda elegible.
exports.cancelOrder = async (req, res) => {

    if (req.user.role !== 'cajero') return res.sendStatus(403)

    const orderId = Number(req.params.id)

    if (!Number.isSafeInteger(orderId) || orderId < 1) return res.status(400).json({ error: 'Comanda inválida.' })

    conexion.beginTransaction(async transactionError => {
        if (transactionError) return res.status(500).json({ error: 'No se pudo iniciar la cancelación.' })
        try {
            const result = await query(`UPDATE ordenes SET status='cancelled'
                WHERE id=? AND status='paid' AND fulfillment_status='En espera'
                AND created_at >= DATE_SUB(NOW(), INTERVAL ${CANCELLATION_WINDOW_MINUTES} MINUTE)
                AND NOT EXISTS (SELECT 1 FROM detalles_ordenes WHERE order_id=ordenes.id AND item_status='Entregado')`, [orderId])
            if (!result.affectedRows) {
                return conexion.rollback(() => res.status(409).json({
                    error: `Solo se pueden cancelar comandas en espera dentro de los primeros ${CANCELLATION_WINDOW_MINUTES} minutos y sin productos ya entregados.`
                }))
            }

            const consumptionRows = await query(
                'SELECT ingredient_id,quantity FROM consumos_inventario_ordenes WHERE order_id=?',
                [orderId]
            )
            for (const consumption of consumptionRows) {
                await query(
                    'UPDATE ingredientes SET stock_quantity=stock_quantity+? WHERE id=?',
                    [consumption.quantity, consumption.ingredient_id]
                )
            }
            await recordEvent(orderId, 'cancelada', 'La comanda fue cancelada desde el punto de venta.')

            conexion.commit(commitError => {
                if (commitError) {
                    return conexion.rollback(() => res.status(500).json({ error: 'No se pudo confirmar la cancelación.' }))
                }
                return res.json({ message: 'Comanda cancelada e inventario restaurado.' })
            })
        } catch (error) {
            console.error('Error al cancelar comanda:', error)
            conexion.rollback(() => res.status(500).json({ error: 'No se pudo cancelar la comanda.' }))
        }
    })

}


let timeoutMonitor
// Supervisa comandas vencidas.
exports.startTimeoutMonitor = () => {

    if (timeoutMonitor) return

    timeoutMonitor = setInterval(async () => {

        try {

            await query(`UPDATE ordenes SET fulfillment_status='No entregado'
                WHERE status='paid' AND fulfillment_status='Listo para entregar'
                AND ready_at <= DATE_SUB(NOW(), INTERVAL ${READY_TIMEOUT_MINUTES} MINUTE)`)

            await query(`INSERT INTO historial_ordenes (order_id,event_type,message)
                SELECT ordenes.id,'alerta_no_entregado',CONCAT('Alerta: la comanda ',ordenes.order_code,' lleva más de ${READY_TIMEOUT_MINUTES} minutos lista y no se ha entregado.')
                FROM ordenes
                WHERE ordenes.status='paid' AND ordenes.fulfillment_status='No entregado'
                AND ordenes.ready_at <= DATE_SUB(NOW(), INTERVAL ${READY_TIMEOUT_MINUTES} MINUTE)
                ON DUPLICATE KEY UPDATE message=VALUES(message)`)

        } catch (error) {

            console.error('Error en verificación de comandas no entregadas:', error)

        }

    }, 15000)

    timeoutMonitor.unref()

}

// Comparte las configuraciones de tiempos.
exports.settings = {

    readyTimeoutMinutes: READY_TIMEOUT_MINUTES,

    cancellationWindowMinutes: CANCELLATION_WINDOW_MINUTES

}
