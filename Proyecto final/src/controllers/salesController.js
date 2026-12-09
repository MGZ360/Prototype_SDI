const conexion = require('../database/db')
const rentalController = require('./rentalController')

const query = (sql, params = []) => new Promise((resolve, reject) => {
    conexion.query(sql, params, (error, results) => error ? reject(error) : resolve(results))
})

const salesQueries = {
    restaurante: `SELECT 'restaurante' AS sale_type,o.id,o.order_code AS reference,
            DATE_FORMAT(o.paid_at,'%Y-%m-%d %H:%i') AS sale_date,
            o.customer_name,cashier.name AS employee_name,
            GROUP_CONCAT(CONCAT(COALESCE(items.product_name,productos.name),' x ',items.quantity)
                ORDER BY items.id SEPARATOR ', ') AS description,
            totals.total,NULL AS incidents
        FROM ordenes o
        JOIN usuarios cashier ON cashier.id=o.cashier_id
        JOIN vista_totales_ordenes totals ON totals.order_id=o.id
        LEFT JOIN detalles_ordenes items ON items.order_id=o.id
        LEFT JOIN productos ON productos.id=items.product_id
        WHERE o.status='paid'
        GROUP BY o.id,o.order_code,o.paid_at,o.customer_name,cashier.name,totals.total
        ORDER BY o.paid_at DESC,o.id DESC`,
    salones: `SELECT 'salones' AS sale_type,r.id,r.reservation_code AS reference,
            DATE_FORMAT(r.event_date,'%Y-%m-%d') AS sale_date,
            r.client_name AS customer_name,cashier.name AS employee_name,
            CONCAT_WS(' + ',CONCAT('Salón: ',rooms.name),
                CASE WHEN inflatable.id IS NULL THEN NULL
                    ELSE CONCAT('Brincolín: ',models.name,' x ',inflatable.quantity) END) AS description,
            costs.total_cost AS total,
            CONCAT_WS(' | ',
                NULLIF((SELECT GROUP_CONCAT(CONCAT(i.category,': ',i.description,' ($',FORMAT(i.retained_amount,2),')') SEPARATOR '; ')
                    FROM incidencias_garantias_eventos i WHERE i.reservation_id=r.id),''),
                NULLIF((SELECT GROUP_CONCAT(CONCAT(i.category,': ',i.description,' ($',FORMAT(i.retained_amount,2),')') SEPARATOR '; ')
                    FROM brincolines_reservas_eventos link
                    JOIN incidencias_garantias_brincolines i ON i.reservation_id=link.inflatable_reservation_id
                    WHERE link.event_reservation_id=r.id),'')
            ) AS incidents
        FROM reservas_eventos r
        JOIN tareas_mantenimiento_salones maintenance
            ON maintenance.reservation_id=r.id AND maintenance.status='completed'
        JOIN salones_eventos rooms ON rooms.id=r.room_id
        JOIN usuarios cashier ON cashier.id=r.cashier_id
        JOIN vista_costos_reservas_eventos costs ON costs.reservation_id=r.id
        LEFT JOIN brincolines_reservas_eventos link ON link.event_reservation_id=r.id
        LEFT JOIN reservas_brincolines inflatable ON inflatable.id=link.inflatable_reservation_id
        LEFT JOIN modelos_brincolines models ON models.id=inflatable.model_id
        WHERE r.status IN ('reserved','confirmed')
        ORDER BY r.event_date DESC,r.id DESC`,
    brincolines: `SELECT 'brincolines' AS sale_type,r.id,r.reservation_code AS reference,
            DATE_FORMAT(r.rental_date,'%Y-%m-%d') AS sale_date,
            r.customer_name,employee.name AS employee_name,
            CONCAT(models.name,' x ',r.quantity) AS description,
            costs.total_price AS total,
            (SELECT GROUP_CONCAT(CONCAT(i.category,': ',i.description,' ($',FORMAT(i.retained_amount,2),')') SEPARATOR '; ')
                FROM incidencias_garantias_brincolines i WHERE i.reservation_id=r.id) AS incidents
        FROM reservas_brincolines r
        JOIN usuarios employee ON employee.id=r.created_by
        JOIN modelos_brincolines models ON models.id=r.model_id
        JOIN vista_costos_reservas_brincolines costs ON costs.reservation_id=r.id
        WHERE r.status='completed'
          AND NOT EXISTS (
              SELECT 1 FROM brincolines_reservas_eventos link
              WHERE link.inflatable_reservation_id=r.id
          )
        ORDER BY r.rental_date DESC,r.id DESC`
}

exports.renderSales = (req, res) => res.render('ventas', { user: req.user })

exports.listSales = async (req, res) => {
    const type = String(req.query.tipo || 'todos')
    const allowedTypes = ['todos', ...Object.keys(salesQueries)]
    if (!allowedTypes.includes(type)) {
        return res.status(400).json({ error: 'El filtro de ventas no es válido.' })
    }

    try {
        await rentalController.ensureRoomMaintenanceTasks()
        const selectedTypes = type === 'todos' ? Object.keys(salesQueries) : [type]
        const resultSets = await Promise.all(selectedTypes.map(saleType => query(salesQueries[saleType])))
        const sales = resultSets.reduce((allSales, resultSet) => allSales.concat(resultSet), [])
        sales.sort((left, right) => String(right.sale_date).localeCompare(String(left.sale_date)))
        return res.json({ sales })
    } catch (error) {
        console.error('Error al consultar el historial de ventas:', error)
        return res.status(500).json({ error: 'No se pudo consultar el historial de ventas.' })
    }
}
