const conexion = require('../database/db')

const paymentMethods = ['efectivo', 'tarjeta', 'transferencia']
const incidentCategories = ['mobiliario', 'brincolin', 'limpieza_extraordinaria', 'otro']
const money = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100

const query = (sql, params = []) => new Promise((resolve, reject) => {
    conexion.query(sql, params, (error, results) => error ? reject(error) : resolve(results))
})

const queryOn = (connection, sql, params = []) => new Promise((resolve, reject) => {
    connection.query(sql, params, (error, results) => error ? reject(error) : resolve(results))
})

const getTransactionConnection = () => new Promise((resolve, reject) => {
    conexion.getTransactionConnection((error, connection) => error ? reject(error) : resolve(connection))
})

const withTransaction = async callback => {
    const connection = await getTransactionConnection()
    try {
        await new Promise((resolve, reject) => connection.beginTransaction(error => error ? reject(error) : resolve()))
        const result = await callback(connection)
        await new Promise((resolve, reject) => connection.commit(error => error ? reject(error) : resolve()))
        return result
    } catch (error) {
        await new Promise(resolve => connection.rollback(() => resolve()))
        throw error
    } finally {
        connection.release()
    }
}

const httpError = (status, message) => Object.assign(new Error(message), { status })
const fail = (res, error, context) => {
    if (error.status) return res.status(error.status).json({ error: error.message })
    console.error(context, error)
    return res.status(500).json({ error: 'No se pudo procesar la operación financiera.' })
}

const validId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0
const validMoney = value => Number.isFinite(Number(value)) && Number(value) > 0
const validNonNegativeMoney = value => Number.isFinite(Number(value)) && Number(value) >= 0
const financeTables = {
    salon: {
        reservationTable: 'reservas_eventos',
        totalsView: 'vista_costos_reservas_eventos',
        totalColumn: 'total_cost',
        dateColumn: 'event_date',
        responsibleNameColumn: 'client_name',
        responsiblePhoneColumn: 'client_phone',
        paymentsTable: 'pagos_reservas_eventos',
        guaranteesTable: 'garantias_reservas_eventos',
        incidentsTable: 'incidencias_garantias_eventos',
        refundsTable: 'devoluciones_garantias_eventos'
    },
    brincolin: {
        reservationTable: 'reservas_brincolines',
        totalsView: 'vista_costos_reservas_brincolines',
        totalColumn: 'total_price',
        dateColumn: 'rental_date',
        responsibleNameColumn: 'customer_name',
        responsiblePhoneColumn: 'customer_phone',
        paymentsTable: 'pagos_reservas_brincolines',
        guaranteesTable: 'garantias_reservas_brincolines',
        incidentsTable: 'incidencias_garantias_brincolines',
        refundsTable: 'devoluciones_garantias_brincolines'
    }
}
const getFinanceConfig = req => {
    const type = req.params.type || 'salon'
    if (!financeTables[type]) throw httpError(400, 'Tipo de reserva inválido.')
    return { type, ...financeTables[type] }
}

exports.renderAdminReservations = (req, res) => res.render('admin-reservas', { user: req.user })

exports.listReservations = async (req, res) => {
    try {
        const [reservations, payments, guarantees, incidents, refunds, settings] = await Promise.all([
            query(`SELECT r.id,r.reservation_code,r.room_id,r.cashier_id,r.client_name,r.client_phone,
                    DATE_FORMAT(r.event_date,'%Y-%m-%d') AS event_date,
                    DATE_FORMAT(r.start_time,'%H:%i') AS start_time,
                    DATE_FORMAT(r.end_time,'%H:%i') AS end_time,costs.total_cost,r.status,
                    rooms.name AS room_name,usuarios.name AS cashier_name,'salon' AS reservation_type,
                    r.event_audience,r.child_supervisor_name,
                    DATE_FORMAT(DATE_SUB(r.event_date,INTERVAL 7 DAY),'%Y-%m-%d') AS liquidation_deadline,
                    DATEDIFF(DATE_SUB(r.event_date,INTERVAL 7 DAY),CURDATE()) AS days_to_deadline
                FROM reservas_eventos r
                JOIN vista_costos_reservas_eventos costs ON costs.reservation_id=r.id
                JOIN salones_eventos rooms ON rooms.id=r.room_id
                JOIN usuarios ON usuarios.id=r.cashier_id
                UNION ALL
                SELECT r.id,r.reservation_code,NULL AS room_id,r.created_by AS cashier_id,
                    r.customer_name AS client_name,r.customer_phone AS client_phone,
                    DATE_FORMAT(r.rental_date,'%Y-%m-%d') AS event_date,NULL AS start_time,NULL AS end_time,
                    costs.total_price AS total_cost,r.status,CONCAT('Brincolín: ',m.name) AS room_name,
                    usuarios.name AS cashier_name,'brincolin' AS reservation_type,
                    NULL AS event_audience,NULL AS child_supervisor_name,
                    DATE_FORMAT(DATE_SUB(r.rental_date,INTERVAL 7 DAY),'%Y-%m-%d') AS liquidation_deadline,
                    DATEDIFF(DATE_SUB(r.rental_date,INTERVAL 7 DAY),CURDATE()) AS days_to_deadline
                FROM reservas_brincolines r
                JOIN vista_costos_reservas_brincolines costs ON costs.reservation_id=r.id
                JOIN modelos_brincolines m ON m.id=r.model_id
                JOIN usuarios ON usuarios.id=r.created_by
                WHERE NOT EXISTS (SELECT 1 FROM brincolines_reservas_eventos link
                    WHERE link.inflatable_reservation_id=r.id)
                ORDER BY event_date DESC,start_time DESC,id DESC`),
            query(`SELECT p.id,p.reservation_id,p.amount,p.concept,p.payment_method,
                    DATE_FORMAT(p.paid_at,'%Y-%m-%d %H:%i') AS paid_at,usuarios.name AS registered_by,
                    'salon' AS reservation_type
                FROM pagos_reservas_eventos p JOIN usuarios ON usuarios.id=p.registered_by
                UNION ALL
                SELECT p.id,p.reservation_id,p.amount,p.concept,p.payment_method,
                    DATE_FORMAT(p.paid_at,'%Y-%m-%d %H:%i') AS paid_at,usuarios.name AS registered_by,
                    'brincolin' AS reservation_type
                FROM pagos_reservas_brincolines p JOIN usuarios ON usuarios.id=p.registered_by
                ORDER BY paid_at,id`),
            query(`SELECT g.reservation_id,g.expected_amount,g.paid_amount,g.payment_method,
                    DATE_FORMAT(g.paid_at,'%Y-%m-%d %H:%i') AS paid_at,usuarios.name AS recorded_by,
                    'salon' AS reservation_type
                FROM garantias_reservas_eventos g LEFT JOIN usuarios ON usuarios.id=g.recorded_by
                UNION ALL
                SELECT g.reservation_id,g.expected_amount,g.paid_amount,g.payment_method,
                    DATE_FORMAT(g.paid_at,'%Y-%m-%d %H:%i') AS paid_at,usuarios.name AS recorded_by,
                    'brincolin' AS reservation_type
                FROM garantias_reservas_brincolines g LEFT JOIN usuarios ON usuarios.id=g.recorded_by`),
            query(`SELECT i.id,i.reservation_id,i.category,i.description,i.retained_amount,
                    DATE_FORMAT(i.recorded_at,'%Y-%m-%d %H:%i') AS recorded_at,usuarios.name AS recorded_by,
                    'salon' AS reservation_type
                FROM incidencias_garantias_eventos i JOIN usuarios ON usuarios.id=i.recorded_by
                UNION ALL
                SELECT i.id,i.reservation_id,i.category,i.description,i.retained_amount,
                    DATE_FORMAT(i.recorded_at,'%Y-%m-%d %H:%i') AS recorded_at,usuarios.name AS recorded_by,
                    'brincolin' AS reservation_type
                FROM incidencias_garantias_brincolines i JOIN usuarios ON usuarios.id=i.recorded_by
                ORDER BY recorded_at,id`),
            query(`SELECT r.id,r.reservation_id,r.amount,r.payment_method,
                    DATE_FORMAT(r.returned_at,'%Y-%m-%d %H:%i') AS returned_at,usuarios.name AS returned_by,
                    'salon' AS reservation_type
                FROM devoluciones_garantias_eventos r JOIN usuarios ON usuarios.id=r.returned_by
                UNION ALL
                SELECT r.id,r.reservation_id,r.amount,r.payment_method,
                    DATE_FORMAT(r.returned_at,'%Y-%m-%d %H:%i') AS returned_at,usuarios.name AS returned_by,
                    'brincolin' AS reservation_type
                FROM devoluciones_garantias_brincolines r JOIN usuarios ON usuarios.id=r.returned_by
                ORDER BY returned_at,id`),
            query(`SELECT CAST(setting_value AS DECIMAL(5,2)) AS guarantee_percent
                FROM configuracion_rentas WHERE setting_key='reservation_guarantee_percent' LIMIT 1`)
        ])

        const byReservation = rows => {
            const grouped = new Map()
            for (const row of rows) {
                const key = `${row.reservation_type}:${Number(row.reservation_id)}`
                const list = grouped.get(key) || []
                list.push(row)
                grouped.set(key, list)
            }
            return grouped
        }
        const paymentsByReservation = byReservation(payments)
        const guaranteesByReservation = new Map(guarantees.map(row => [`${row.reservation_type}:${Number(row.reservation_id)}`, row]))
        const incidentsByReservation = byReservation(incidents)
        const refundsByReservation = byReservation(refunds)
        const guaranteePercent = Number(settings[0] && settings[0].guarantee_percent)
        if (!Number.isFinite(guaranteePercent) || guaranteePercent <= 0 || guaranteePercent > 100) {
            throw new Error('El porcentaje de garantía no está configurado correctamente.')
        }
        if (reservations.some(reservation => !guaranteesByReservation.has(`${reservation.reservation_type}:${Number(reservation.id)}`))) {
            throw new Error('Hay reservas sin una configuración de garantía asociada.')
        }

        const result = reservations.map(reservation => {
            const reservationId = Number(reservation.id)
            const key = `${reservation.reservation_type}:${reservationId}`
            const reservationPayments = paymentsByReservation.get(key) || []
            const reservationIncidents = incidentsByReservation.get(key) || []
            const reservationRefunds = refundsByReservation.get(key) || []
            const guarantee = guaranteesByReservation.get(key)
            const totalCost = money(reservation.total_cost)
            const advanceRequired = money(totalCost * 0.5)
            const amountPaid = money(reservationPayments.reduce((sum, payment) => sum + Number(payment.amount), 0))
            const balance = money(Math.max(0, totalCost - amountPaid))
            const overpayment = money(Math.max(0, amountPaid - totalCost))
            const retainedAmount = money(reservationIncidents.reduce((sum, incident) => sum + Number(incident.retained_amount), 0))
            const refundedAmount = money(reservationRefunds.reduce((sum, refund) => sum + Number(refund.amount), 0))
            const guaranteePaid = Number(guarantee && guarantee.paid_amount || 0)
            let paymentStatus = 'pending_advance'
            if (balance <= 0) paymentStatus = 'liquidated'
            else if (amountPaid >= advanceRequired) {
                paymentStatus = Number(reservation.days_to_deadline) <= 0
                    ? 'liquidation_pending'
                    : 'advance_paid'
            }

            let guaranteeStatus = 'pending'
            if (guaranteePaid > 0 && retainedAmount >= guaranteePaid) guaranteeStatus = 'fully_retained'
            else if (retainedAmount > 0) guaranteeStatus = 'partially_retained'
            else if (guaranteePaid > 0 && refundedAmount >= guaranteePaid) guaranteeStatus = 'refunded'
            else if (guaranteePaid > 0) guaranteeStatus = 'paid'

            return {
                ...reservation,
                id: reservationId,
                total_cost: totalCost,
                amount_paid: amountPaid,
                balance,
                overpayment,
                advance_required: advanceRequired,
                payment_status: paymentStatus,
                payment_alert: balance > 0 && Number(reservation.days_to_deadline) <= 10,
                guarantee: {
                    expected_amount: Number(guarantee && guarantee.expected_amount || 0),
                    paid_amount: guaranteePaid,
                    payment_method: guarantee && guarantee.payment_method,
                    paid_at: guarantee && guarantee.paid_at,
                    recorded_by: guarantee && guarantee.recorded_by,
                    retained_amount: retainedAmount,
                    refunded_amount: refundedAmount,
                    refundable_amount: money(Math.max(0, guaranteePaid - retainedAmount - refundedAmount)),
                    status: guaranteeStatus
                },
                payments: reservationPayments,
                incidents: reservationIncidents,
                refunds: reservationRefunds
            }
        })

        return res.json({ reservations: result, guaranteePercent })
    } catch (error) {
        return fail(res, error, 'Error al consultar reservas y movimientos financieros:')
    }
}

exports.updateResponsible = async (req, res) => {
    const id = Number(req.params.id)
    const name = String(req.body && req.body.name || '').trim()
    const phone = String(req.body && req.body.phone || '').trim()
    if (!validId(id) || !name || name.length > 120 || !phone || phone.length > 30) {
        return res.status(400).json({ error: 'Ingresa nombre y teléfono válidos para la persona responsable.' })
    }
    try {
        const config = getFinanceConfig(req)
        await withTransaction(async connection => {
            if (config.type === 'salon') {
                await queryOn(connection, `SELECT inflatable.id FROM reservas_brincolines inflatable
                    JOIN brincolines_reservas_eventos link ON link.inflatable_reservation_id=inflatable.id
                    WHERE link.event_reservation_id=? AND inflatable.status IN ('reserved','confirmed') FOR UPDATE`, [id])
            }
            const reservations = await queryOn(connection, `SELECT id FROM ${config.reservationTable}
                WHERE id=? AND status IN ('reserved','confirmed') FOR UPDATE`, [id])
            if (!reservations.length) throw httpError(404, 'No se encontró una reserva activa para actualizar.')
            await queryOn(connection, `UPDATE ${config.reservationTable}
                SET ${config.responsibleNameColumn}=?,${config.responsiblePhoneColumn}=? WHERE id=?`, [name, phone, id])
            if (config.type === 'salon') {
                await queryOn(connection, `UPDATE reservas_brincolines inflatable
                    JOIN brincolines_reservas_eventos link ON link.inflatable_reservation_id=inflatable.id
                    SET inflatable.customer_name=?,inflatable.customer_phone=?
                    WHERE link.event_reservation_id=? AND inflatable.status IN ('reserved','confirmed')`,
                [name, phone, id])
            }
        })
        return res.json({ message: 'Responsable de la reserva actualizado.' })
    } catch (error) {
        return fail(res, error, 'Error al actualizar responsable de reserva:')
    }
}

exports.recordPayment = async (req, res) => {
    const id = Number(req.params.id)
    const amount = money(req.body && req.body.amount)
    const paymentMethod = String(req.body && req.body.paymentMethod || '')
    if (!validId(id) || !validMoney(amount) || !paymentMethods.includes(paymentMethod)) {
        return res.status(400).json({ error: 'Reserva, importe o método de pago inválido.' })
    }
    try {
        const config = getFinanceConfig(req)
        await withTransaction(async connection => {
            const reservations = await queryOn(connection, `SELECT reservation.id,reservation.status,
                    DATEDIFF(DATE_SUB(reservation.${config.dateColumn},INTERVAL 7 DAY),CURDATE()) AS days_to_deadline
                FROM ${config.reservationTable} reservation
                WHERE reservation.id=? FOR UPDATE`, [id])
            if (!reservations.length) throw httpError(404, 'No se encontró la reserva.')
            const reservation = reservations[0]
            if (reservation.status === 'cancelled') throw httpError(409, 'No se pueden registrar pagos a una reserva cancelada.')
            const costRows = await queryOn(connection, `SELECT ${config.totalColumn} AS total_cost
                FROM ${config.totalsView} WHERE reservation_id=?`, [id])
            if (!costRows.length) throw new Error('No se pudo calcular el total de la reserva.')
            const paymentRows = await queryOn(connection, `SELECT COALESCE(SUM(amount),0) AS paid
                FROM ${config.paymentsTable} WHERE reservation_id=?`, [id])
            const paid = money(paymentRows[0].paid)
            const total = money(costRows[0].total_cost)
            const balance = money(Math.max(0, total - paid))
            if (amount > balance) throw httpError(409, 'El importe supera el saldo pendiente de la reserva.')
            if (Number(reservation.days_to_deadline) <= 0 && amount < balance) {
                throw httpError(409, 'La fecha límite venció; el pago debe cubrir el saldo pendiente completo.')
            }
            const advanceRequired = money(total * 0.5)
            const advancePart = money(Math.min(amount, Math.max(0, advanceRequired - paid)))
            const liquidationPart = money(amount - advancePart)
            if (advancePart > 0) {
                await queryOn(connection, `INSERT INTO ${config.paymentsTable}
                    (reservation_id,amount,concept,payment_method,registered_by)
                    VALUES (?,?,'anticipo',?,?)`, [id, advancePart, paymentMethod, req.user.id])
            }
            if (liquidationPart > 0) {
                await queryOn(connection, `INSERT INTO ${config.paymentsTable}
                    (reservation_id,amount,concept,payment_method,registered_by)
                    VALUES (?,?,'liquidacion',?,?)`, [id, liquidationPart, paymentMethod, req.user.id])
            }
        })
        return res.status(201).json({ message: 'Pago registrado en el historial de la reserva.' })
    } catch (error) {
        return fail(res, error, 'Error al registrar pago de reserva:')
    }
}

exports.recordGuaranteePayment = async (req, res) => {
    const id = Number(req.params.id)
    const amount = money(req.body && req.body.amount)
    const paymentMethod = String(req.body && req.body.paymentMethod || '')
    if (!validId(id) || !validMoney(amount) || !paymentMethods.includes(paymentMethod)) {
        return res.status(400).json({ error: 'Reserva, importe o método de pago de garantía inválido.' })
    }
    try {
        const config = getFinanceConfig(req)
        await withTransaction(async connection => {
            const reservations = await queryOn(connection, `SELECT id,status FROM ${config.reservationTable} WHERE id=? FOR UPDATE`, [id])
            if (!reservations.length) throw httpError(404, 'No se encontró la reserva.')
            if (reservations[0].status === 'cancelled') throw httpError(409, 'No se puede cobrar la garantía de una reserva cancelada.')
            const guarantees = await queryOn(connection, `SELECT expected_amount,paid_amount
                FROM ${config.guaranteesTable} WHERE reservation_id=? FOR UPDATE`, [id])
            if (!guarantees.length) throw httpError(409, 'La reserva no tiene una garantía configurada.')
            const guarantee = guarantees[0]
            if (Number(guarantee.paid_amount) > 0) throw httpError(409, 'La garantía ya tiene un pago registrado.')
            if (money(guarantee.expected_amount) !== amount) {
                throw httpError(409, `El importe de la garantía debe ser ${money(guarantee.expected_amount).toFixed(2)}.`)
            }
            await queryOn(connection, `UPDATE ${config.guaranteesTable}
                SET paid_amount=?,payment_method=?,paid_at=NOW(),recorded_by=? WHERE reservation_id=?`,
            [amount, paymentMethod, req.user.id, id])
        })
        return res.status(201).json({ message: 'Depósito de garantía registrado.' })
    } catch (error) {
        return fail(res, error, 'Error al registrar depósito de garantía:')
    }
}

exports.recordIncident = async (req, res) => {
    const id = Number(req.params.id)
    const category = String(req.body && req.body.category || '')
    const description = String(req.body && req.body.description || '').trim()
    const rawAmount = req.body && req.body.amount
    const amount = money(req.body && req.body.amount)
    if (!validId(id) || rawAmount == null || String(rawAmount).trim() === '' ||
        !incidentCategories.includes(category) || !description || description.length > 500 || !validNonNegativeMoney(amount)) {
        return res.status(400).json({ error: 'Completa el tipo, motivo e importe de retención correctamente.' })
    }
    try {
        const config = getFinanceConfig(req)
        await withTransaction(async connection => {
            const reservations = await queryOn(connection, `SELECT id FROM ${config.reservationTable} WHERE id=? FOR UPDATE`, [id])
            if (!reservations.length) throw httpError(404, 'No se encontró la reserva.')
            const guarantees = await queryOn(connection, `SELECT paid_amount FROM ${config.guaranteesTable}
                WHERE reservation_id=? FOR UPDATE`, [id])
            if (!guarantees.length || Number(guarantees[0].paid_amount) <= 0) {
                throw httpError(409, 'Registra el pago de la garantía antes de retener un importe.')
            }
            const [totals] = await queryOn(connection, `SELECT
                COALESCE((SELECT SUM(retained_amount) FROM ${config.incidentsTable} WHERE reservation_id=?),0) AS retained,
                COALESCE((SELECT SUM(amount) FROM ${config.refundsTable} WHERE reservation_id=?),0) AS refunded`,
            [id, id])
            if (money(Number(totals.retained) + Number(totals.refunded) + amount) > money(guarantees[0].paid_amount)) {
                throw httpError(409, 'La retención supera el saldo disponible de la garantía.')
            }
            await queryOn(connection, `INSERT INTO ${config.incidentsTable}
                (reservation_id,category,description,retained_amount,recorded_by)
                VALUES (?,?,?,?,?)`, [id, category, description, amount, req.user.id])
        })
        return res.status(201).json({ message: 'Incidencia y retención agregadas al historial de la garantía.' })
    } catch (error) {
        return fail(res, error, 'Error al registrar incidencia de garantía:')
    }
}

exports.recordRefund = async (req, res) => {
    const id = Number(req.params.id)
    const amount = money(req.body && req.body.amount)
    const paymentMethod = String(req.body && req.body.paymentMethod || '')
    if (!validId(id) || !validMoney(amount) || !paymentMethods.includes(paymentMethod)) {
        return res.status(400).json({ error: 'Reserva, importe o método de devolución inválido.' })
    }
    try {
        const config = getFinanceConfig(req)
        await withTransaction(async connection => {
            const reservations = await queryOn(connection, `SELECT id FROM ${config.reservationTable} WHERE id=? FOR UPDATE`, [id])
            if (!reservations.length) throw httpError(404, 'No se encontró la reserva.')
            const guarantees = await queryOn(connection, `SELECT paid_amount,payment_method
                FROM ${config.guaranteesTable} WHERE reservation_id=? FOR UPDATE`, [id])
            if (!guarantees.length || Number(guarantees[0].paid_amount) <= 0) {
                throw httpError(409, 'No existe un depósito de garantía pagado que pueda devolverse.')
            }
            if (paymentMethod !== guarantees[0].payment_method) {
                throw httpError(409, 'La devolución debe usar el mismo método con el que se pagó la garantía.')
            }
            const [totals] = await queryOn(connection, `SELECT
                COALESCE((SELECT SUM(retained_amount) FROM ${config.incidentsTable} WHERE reservation_id=?),0) AS retained,
                COALESCE((SELECT SUM(amount) FROM ${config.refundsTable} WHERE reservation_id=?),0) AS refunded`,
            [id, id])
            const paid = money(guarantees[0].paid_amount)
            const retained = money(totals.retained)
            const refunded = money(totals.refunded)
            const available = money(paid - retained - refunded)
            if (amount > available) throw httpError(409, 'La devolución supera el importe disponible de la garantía.')
            if (retained === 0 && amount !== available) {
                throw httpError(409, 'Sin incidencias registradas, se debe devolver el saldo completo de la garantía.')
            }
            await queryOn(connection, `INSERT INTO ${config.refundsTable}
                (reservation_id,amount,payment_method,returned_by)
                VALUES (?,?,?,?)`, [id, amount, paymentMethod, req.user.id])
        })
        return res.status(201).json({ message: 'Devolución registrada con el método de pago original.' })
    } catch (error) {
        return fail(res, error, 'Error al registrar devolución de garantía:')
    }
}

exports.updateGuaranteePercent = async (req, res) => {
    const percent = Number(req.body && req.body.percent)
    if (!Number.isFinite(percent) || percent < 0.01 || percent > 100) {
        return res.status(400).json({ error: 'El porcentaje de garantía debe estar entre 0.01 y 100.' })
    }
    try {
        const settings = await query(`SELECT setting_key FROM configuracion_rentas
            WHERE setting_key='reservation_guarantee_percent' LIMIT 1`)
        if (!settings.length) throw httpError(500, 'No existe la configuración del depósito de garantía.')
        await query(`UPDATE configuracion_rentas
            SET setting_value=?,updated_by=? WHERE setting_key='reservation_guarantee_percent'`, [String(percent), req.user.id])
        return res.json({ message: 'Porcentaje de garantía actualizado. Solo afecta reservas nuevas.' })
    } catch (error) {
        return fail(res, error, 'Error al actualizar política de garantía:')
    }
}
