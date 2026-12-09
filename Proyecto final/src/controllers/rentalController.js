// Controlador de catalogo, disponibilidad, calendario y creacion de reservas de salones.
const conexion = require('../database/db')
const crypto = require('crypto')
const TERMS_ACCEPTANCE = 'Si estoy de acuerdo con los términos y condiciones'

// Ejecuta consultas SQL por promesas para poder usar async/await en las funciones.
const query = (sql, params = []) => new Promise((resolve, reject) => {
    conexion.query(sql, params, (error, results) => error ? reject(error) : resolve(results))
})
const queryOn = (connection, sql, params = []) => new Promise((resolve, reject) => {
    connection.query(sql, params, (error, results) => error ? reject(error) : resolve(results))
})
const transactionConnection = () => new Promise((resolve, reject) => {
    conexion.getTransactionConnection((error, connection) => error ? reject(error) : resolve(connection))
})

// Valida fechas y horas recibidas antes de consultar o guardar una reserva.
const validDate = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false
    const parsed = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}
// Redondea importes monetarios con precision de dos decimales.
const decimal = value => Math.round(Number(value || 0) * 100) / 100

const attachRoomAmenities = async rooms => {
    if (!rooms.length) return rooms
    const ids = rooms.map(room => room.id)
    const rows = await query('SELECT room_id,amenity FROM amenidades_salones WHERE room_id IN (?) ORDER BY amenity', [ids])
    const amenitiesByRoom = new Map(rooms.map(room => [String(room.id), []]))
    for (const row of rows) amenitiesByRoom.get(String(row.room_id)).push(row.amenity)
    return rooms.map(room => ({ ...room, amenities: amenitiesByRoom.get(String(room.id)) || [] }))
}

exports.ensureRoomMaintenanceTasks = async () => {
    await query(`INSERT INTO tareas_mantenimiento_salones (reservation_id,room_id)
        SELECT r.id,r.room_id
        FROM reservas_eventos r
        WHERE r.status IN ('reserved','confirmed')
          AND TIMESTAMP(r.event_date,r.end_time) <= NOW()
        ON DUPLICATE KEY UPDATE reservation_id=VALUES(reservation_id)`)
}

// Renderiza la pagina de renta cargando los salones y alimentos disponibles.
exports.renderPage = async (req, res) => {
    try {
        await exports.ensureRoomMaintenanceTasks()
        const [roomRows, foods] = await Promise.all([
            query(`SELECT r.* FROM salones_eventos r
                WHERE r.active=TRUE AND NOT EXISTS (
                    SELECT 1 FROM tareas_mantenimiento_salones t
                    WHERE t.room_id=r.id AND t.status IN ('pending','in_progress')
                ) ORDER BY r.capacity`),
            query('SELECT * FROM alimentos WHERE active = TRUE ORDER BY name')
        ])
        const rooms = await attachRoomAmenities(roomRows)
        return res.render('renta_salones', { user: req.user, rooms, foods })
    } catch (error) {
        console.error('Error al cargar renta de salones:', error)
        return res.status(500).render('renta_salones', { user: req.user, rooms: [], foods: [] })
    }
}

// Consulta que salones estan libres en una fecha, horario y categoria determinados.
exports.getAvailability = async (req, res) => {
    try {
        await exports.ensureRoomMaintenanceTasks()
        const date = req.query.date
        const capacity = ['all', 'chico', 'mediano', 'grande'].includes(req.query.capacity) ? req.query.capacity : 'all'
        if (!validDate(date)) return res.status(400).json({ error: 'Fecha inválida.' })

        let sql = `SELECT r.* FROM salones_eventos r
            WHERE r.active=TRUE AND NOT EXISTS (
                SELECT 1 FROM tareas_mantenimiento_salones t
                WHERE t.room_id=r.id AND t.status IN ('pending','in_progress')
            )`
        const params = []
        if (capacity !== 'all') { sql += ' AND size_category = ?'; params.push(capacity) }
        sql += ' ORDER BY capacity'
        const rooms = await attachRoomAmenities(await query(sql, params))

        for (const room of rooms) {
            const conflicts = await query(`SELECT id FROM reservas_eventos
                WHERE room_id = ? AND event_date = ? AND status IN ('reserved','confirmed') LIMIT 1`, [room.id, date])
            room.status = conflicts.length ? 'Ocupado' : 'Disponible'
        }
        return res.json({ rooms })
    } catch (error) {
        console.error(error)
        return res.status(500).json({ error: 'No se pudo consultar la disponibilidad.' })
    }
}

// Consulta las fechas ocupadas de un mes para marcar el calendario.
exports.getCalendar = async (req, res) => {
    try {
        const year = Number(req.query.year)
        const month = Number(req.query.month)
        if (!Number.isInteger(year) || year < 2020 || !Number.isInteger(month) || month < 1 || month > 12) return res.status(400).json({ error: 'Mes inválido.' })
        const days = await query(`SELECT event_date, COUNT(*) AS total
            FROM reservas_eventos
            WHERE status IN ('reserved','confirmed') AND event_date >= ? AND event_date < DATE_ADD(?, INTERVAL 1 MONTH)
            GROUP BY event_date`, [`${year}-${String(month).padStart(2, '0')}-01`, `${year}-${String(month).padStart(2, '0')}-01`])
        return res.json({ busyDates: days.map(row => String(row.event_date).slice(0, 10)) })
    } catch (error) {
        console.error(error)
        return res.status(500).json({ error: 'No se pudo consultar el calendario.' })
    }
}

// Devuelve el catalogo de alimentos incluido en los paquetes de eventos.
exports.getFoods = async (req, res) => {
    try {
        const foods = await query('SELECT id,name,description,price FROM alimentos WHERE active = TRUE ORDER BY name')
        return res.json({ foods })
    } catch (error) {
        return res.status(500).json({ error: 'No se pudo cargar el catálogo de alimentos.' })
    }
}

exports.getRentalConfiguration = async (req, res) => {
    try {
        const settings = await query(`SELECT CAST(setting_value AS DECIMAL(5,2)) AS guarantee_percent
            FROM configuracion_rentas WHERE setting_key='reservation_guarantee_percent' LIMIT 1`)
        if (!settings.length) return res.status(500).json({ error: 'No está configurado el porcentaje de garantía.' })
        const guaranteePercent = Number(settings[0].guarantee_percent)
        if (!Number.isFinite(guaranteePercent) || guaranteePercent <= 0 || guaranteePercent > 100) {
            return res.status(500).json({ error: 'El porcentaje de garantía configurado no es válido.' })
        }
        return res.json({ guaranteePercent })
    } catch (error) {
        console.error('Error al consultar configuración de renta:', error)
        return res.status(500).json({ error: 'No se pudo consultar la configuración de renta.' })
    }
}

// Valida los datos, evita conflictos de horario y guarda una reserva con anticipo.
exports.createReservation = async (req, res) => {
    // Recoge y normaliza todos los datos recibidos por el formulario de renta.
    const body = req.body || {}
    const roomId = Number(body.roomId)
    const date = String(body.date || '')
    // Keep the legacy time columns aligned with a full-day salon reservation.
    const start = '00:00:00'
    const end = '23:59:59'
    const modality = String(body.modality || '')
    const clientName = String(body.clientName || '').trim()
    const clientPhone = String(body.clientPhone || '').trim()
    const termsAcceptance = String(body.termsAcceptance || '')
    const eventAudience = String(body.eventAudience || '')
    const childSupervisorName = eventAudience === 'children'
        ? String(body.childSupervisorName || '').trim()
        : null
    const initialPaymentAmount = decimal(body.initialPaymentAmount)
    const paymentMethod = String(body.paymentMethod || '')
    const foodIds = Array.isArray(body.foodIds) ? [...new Set(body.foodIds.map(Number).filter(Number.isInteger))] : []
    const rawInflatableModelId = body.inflatableModelId == null ? '' : String(body.inflatableModelId).trim()
    const hasInflatableModel = rawInflatableModelId !== ''
    const inflatableModelId = hasInflatableModel ? Number(rawInflatableModelId) : null
    const inflatableQuantity = hasInflatableModel ? Number(body.inflatableQuantity) : 0

    if (!['children', 'adults', 'mixed'].includes(eventAudience)) {
        return res.status(400).json({ error: 'Selecciona si el evento será infantil, de adultos o mixto.' })
    }
    if (eventAudience === 'children' && (!childSupervisorName || childSupervisorName.length > 120)) {
        return res.status(400).json({ error: 'Indica el nombre del responsable que vigilará a los niños (máximo 120 caracteres).' })
    }
    if (termsAcceptance !== TERMS_ACCEPTANCE) {
        return res.status(400).json({ error: 'Es necesario aceptar los términos y condiciones para registrar la reserva.' })
    }

    // Valida identificador, fechas, horario, cliente, modalidad y campos obligatorios.
    if (!Number.isInteger(roomId) || !validDate(date) ||
        !clientName || clientName.length > 120 || !clientPhone || clientPhone.length > 30 ||
        !Number.isFinite(initialPaymentAmount) || initialPaymentAmount <= 0 ||
        !['efectivo', 'tarjeta', 'transferencia'].includes(paymentMethod) ||
        !['space','complete'].includes(modality) ||
        (hasInflatableModel && (!Number.isInteger(inflatableModelId) || inflatableModelId < 1 ||
            !Number.isInteger(inflatableQuantity) || inflatableQuantity < 1 || inflatableQuantity > 50))) {
        return res.status(400).json({ error: 'Completa los datos del cliente, el horario y el paquete.' })
    }

    let connection
    try {
        await exports.ensureRoomMaintenanceTasks()
        connection = await transactionConnection()
        await new Promise((resolve, reject) => connection.beginTransaction(error => error ? reject(error) : resolve()))
        // Lock the room row so overlapping requests cannot both pass the schedule check.
        const rooms = await queryOn(connection, `SELECT r.* FROM salones_eventos r
            WHERE r.id=? AND r.active=TRUE AND NOT EXISTS (
                SELECT 1 FROM tareas_mantenimiento_salones t
                WHERE t.room_id=r.id AND t.status IN ('pending','in_progress')
            ) LIMIT 1 FOR UPDATE`, [roomId])
        if (!rooms.length) throw Object.assign(new Error('El salón seleccionado no está disponible o requiere mantenimiento.'), { status: 409 })
        const room = rooms[0]
        const conflicts = await queryOn(connection, `SELECT id FROM reservas_eventos
            WHERE room_id = ? AND event_date = ? AND status IN ('reserved','confirmed') LIMIT 1`, [roomId, date])
        if (conflicts.length) throw Object.assign(new Error('El salón acaba de ser ocupado en ese horario.'), { status: 409 })

        let inflatableModel = null
        if (hasInflatableModel) {
            const models = await queryOn(connection, 'SELECT * FROM modelos_brincolines WHERE id=? AND active=TRUE FOR UPDATE', [inflatableModelId])
            if (!models.length) throw Object.assign(new Error('El brincolín seleccionado ya no está activo.'), { status: 409 })
            const [today] = await queryOn(connection, `SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today`)
            if (date < today.today) throw Object.assign(new Error('La fecha de renta no puede ser anterior a hoy.'), { status: 400 })
            const [inventory] = await queryOn(connection, `SELECT COUNT(*) AS available_units
                FROM unidades_brincolines WHERE model_id=? AND status='available'`, [inflatableModelId])
            const [bookings] = await queryOn(connection, `SELECT COALESCE(SUM(quantity),0) AS reserved_count
                FROM reservas_brincolines WHERE model_id=? AND rental_date=? AND status='reserved'`, [inflatableModelId, date])
            const available = Math.max(0, Number(inventory.available_units) - Number(bookings.reserved_count))
            if (inflatableQuantity > available) {
                throw Object.assign(new Error(`Stock insuficiente de brincolines para esa fecha. Disponibles: ${available}.`), { status: 409 })
            }
            inflatableModel = models[0]
        }

        let foodRows = []
        if (modality === 'complete' && foodIds.length) {
            foodRows = await queryOn(connection, `SELECT id,name,price FROM alimentos WHERE active = TRUE AND id IN (${foodIds.map(() => '?').join(',')})`, foodIds)
        }
        const baseCost = decimal(room.base_price)
        const inflatableCost = inflatableModel ? decimal(Number(inflatableModel.daily_price) * inflatableQuantity) : 0
        const foodCost = modality === 'complete' ? decimal(foodRows.reduce((sum, food) => sum + Number(food.price), 0)) : 0
        const totalCost = decimal(baseCost + inflatableCost + foodCost)
        if (totalCost <= 0) throw Object.assign(new Error('El costo total debe ser mayor a cero.'), { status: 400 })
        const advanceRequired = decimal(totalCost * 0.50)
        if (initialPaymentAmount > totalCost) {
            throw Object.assign(new Error('El pago inicial no puede superar el costo total.'), { status: 400 })
        }
        const [terms] = await queryOn(connection, `SELECT DATE_FORMAT(CURDATE(),'%Y-%m-%d') AS today,
                DATE_FORMAT(DATE_SUB(?,INTERVAL 7 DAY),'%Y-%m-%d') AS liquidation_deadline,
                (SELECT CAST(setting_value AS DECIMAL(5,2)) FROM configuracion_rentas
                 WHERE setting_key='reservation_guarantee_percent' LIMIT 1) AS guarantee_percent`, [date])
        if (date < terms.today) throw Object.assign(new Error('La fecha del evento no puede ser anterior a hoy.'), { status: 400 })
        const requiredInitialPayment = date <= terms.liquidation_deadline ? totalCost : advanceRequired
        if (initialPaymentAmount < requiredInitialPayment) {
            const reason = requiredInitialPayment === totalCost
                ? 'La fecha límite de liquidación ya llegó; se debe cubrir el total para reservar.'
                : 'El pago inicial debe cubrir al menos el 50% del costo total.'
            throw Object.assign(new Error(reason), { status: 400 })
        }
        const guaranteePercent = Number(terms.guarantee_percent)
        if (!Number.isFinite(guaranteePercent) || guaranteePercent <= 0 || guaranteePercent > 100) {
            throw new Error('El porcentaje de garantía configurado no es válido.')
        }
        const guaranteeAmount = Math.max(0.01, decimal(totalCost * guaranteePercent / 100))
        const advanceAmount = Math.min(initialPaymentAmount, advanceRequired)
        const remainingAmount = decimal(totalCost - initialPaymentAmount)
        const reservationCode = `RES-${date.replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 6)}`
        const insertResult = await queryOn(connection, `INSERT INTO reservas_eventos
            (reservation_code,room_id,cashier_id,client_name,client_phone,event_date,start_time,end_time,modality,event_audience,child_supervisor_name,terms_acceptance,base_cost,status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved')`,
        [reservationCode, roomId, req.user.id, clientName, clientPhone, date, start, end, modality, eventAudience, childSupervisorName, termsAcceptance, baseCost])

        await queryOn(connection, `INSERT INTO pagos_reservas_eventos
            (reservation_id,amount,concept,payment_method,registered_by)
            VALUES (?,?,'anticipo',?,?)`, [insertResult.insertId, advanceAmount, paymentMethod, req.user.id])
        const initialLiquidation = decimal(initialPaymentAmount - advanceAmount)
        if (initialLiquidation > 0) {
            await queryOn(connection, `INSERT INTO pagos_reservas_eventos
                (reservation_id,amount,concept,payment_method,registered_by)
                VALUES (?,?,'liquidacion',?,?)`, [insertResult.insertId, initialLiquidation, paymentMethod, req.user.id])
        }
        await queryOn(connection, `INSERT INTO garantias_reservas_eventos
            (reservation_id,expected_amount) VALUES (?,?)`, [insertResult.insertId, guaranteeAmount])

        for (const food of foodRows) {
            const price = decimal(food.price)
            await queryOn(connection, 'INSERT INTO alimentos_reservas_eventos (reservation_id,food_id,quantity,unit_price) VALUES (?, ?, 1, ?)', [insertResult.insertId, food.id, price])
        }

        let inflatableReservationCode = null
        if (inflatableModel) {
            inflatableReservationCode = `BRI-${date.replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`
            const inflatableResult = await queryOn(connection, `INSERT INTO reservas_brincolines
                (reservation_code,model_id,created_by,customer_name,customer_phone,terms_acceptance,rental_date,quantity,unit_price)
                VALUES (?,?,?,?,?,?,?,?,?)`, [
                inflatableReservationCode, inflatableModel.id, req.user.id, clientName, clientPhone, termsAcceptance, date,
                inflatableQuantity, decimal(inflatableModel.daily_price)
            ])
            await queryOn(connection, `INSERT INTO brincolines_reservas_eventos
                (event_reservation_id,inflatable_reservation_id) VALUES (?,?)`, [insertResult.insertId, inflatableResult.insertId])
        }

        await new Promise((resolve, reject) => connection.commit(error => error ? reject(error) : resolve()))
        return res.status(201).json({
            message: 'Reserva confirmada correctamente.',
            reservationCode,
            reservationId: insertResult.insertId,
            inflatableReservationCode,
            costs: { baseCost, inflatableCost, foodCost, totalCost, advanceRequired, advanceAmount, remainingAmount, guaranteeAmount }
        })
    } catch (error) {
        if (connection) await new Promise(resolve => connection.rollback(() => resolve()))
        if (error.status) return res.status(error.status).json({ error: error.message })
        console.error('Error al crear reserva:', error)
        return res.status(500).json({ error: 'No se pudo guardar la reserva.' })
    } finally {
        if (connection) connection.release()
    }
}
