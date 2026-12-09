const conexion = require('../database/db')
const crypto = require('crypto')
const TERMS_ACCEPTANCE = 'Si estoy de acuerdo con los términos y condiciones'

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
const validDate = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false
    const parsed = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}
const positiveNumber = value => Number.isFinite(Number(value)) && Number(value) > 0
const positiveInteger = value => Number.isInteger(Number(value)) && Number(value) > 0
const decimal = value => Math.round(Number(value) * 100) / 100
const localDateString = () => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

const fail = (res, error, context) => {
    if (error.status) return res.status(error.status).json({ error: error.message })
    console.error(context, error)
    return res.status(500).json({ error: 'Ocurrió un error al procesar la solicitud.' })
}

const parseImageUrls = value => {
    const urls = String(value || '').split(/\r?\n/).map(url => url.trim()).filter(Boolean)
    if (urls.length > 10 || urls.some(url => url.length > 500 || (!/^https?:\/\//i.test(url) && !(url.startsWith('/') && !url.startsWith('//'))))) {
        throw httpError(400, 'Las fotografías deben usar una URL http(s) o una ruta local válida (máximo 10).')
    }
    return urls
}

const normalizeModel = body => {
    const model = {
        name: String(body.name || '').trim(),
        description: String(body.description || '').trim(),
        width: Number(body.widthM),
        length: Number(body.lengthM),
        height: Number(body.heightM),
        requiredWidth: Number(body.requiredSpaceWidthM),
        requiredLength: Number(body.requiredSpaceLengthM),
        motors: Number(body.motorCount),
        connections: Number(body.connectionsPerMotor),
        terrain: String(body.terrainRequirements || '').trim(),
        additional: String(body.additionalRequirements || '').trim(),
        imageUrls: parseImageUrls(body.imageUrls),
        dailyPrice: Number(body.dailyPrice)
    }
    const terrainNormalized = model.terrain.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    if (!model.name || model.name.length > 120 || !model.description || model.description.length > 2000 ||
        ![model.width, model.length, model.height, model.requiredWidth, model.requiredLength]
            .every(value => positiveNumber(value) && value <= 99999.99) ||
        !positiveInteger(model.motors) || model.motors > 2147483647 ||
        !positiveInteger(model.connections) || model.connections > 2147483647 ||
        !terrainNormalized.includes('piedra') || !terrainNormalized.includes('grande') ||
        !terrainNormalized.includes('libre') || !terrainNormalized.includes('obstaculo') ||
        model.terrain.length > 2000 || model.additional.length > 2000 ||
        !Number.isFinite(model.dailyPrice) || model.dailyPrice < 0 || model.dailyPrice > 99999999.99) {
        throw httpError(400, 'Completa las dimensiones y requisitos válidos. El terreno debe indicar que estará libre de piedras grandes y obstáculos.')
    }
    return model
}

const attachModelImages = async models => {
    if (!models.length) return models
    const ids = models.map(model => model.id)
    const rows = await query(`SELECT model_id,image_url FROM imagenes_modelos_brincolines
        WHERE model_id IN (?) ORDER BY model_id,image_order`, [ids])
    const imagesByModel = new Map(models.map(model => [String(model.id), []]))
    for (const row of rows) imagesByModel.get(String(row.model_id)).push(row.image_url)
    return models.map(model => ({ ...model, image_urls: imagesByModel.get(String(model.id)) || [] }))
}

exports.renderPage = (req, res) => res.render('brincolines', {
    user: req.user,
    isAdmin: req.user.role === 'admin'
})

exports.getCatalog = async (req, res) => {
    const rentalDate = String(req.query.date || '')
    if (!validDate(rentalDate)) return res.status(400).json({ error: 'Selecciona una fecha válida para consultar disponibilidad.' })
    try {
        if (rentalDate < localDateString()) return res.status(400).json({ error: 'La fecha de renta no puede ser anterior a hoy.' })
        const modelRows = await query(`SELECT m.*,
                (SELECT COUNT(*) FROM unidades_brincolines u WHERE u.model_id = m.id) AS total_units,
                (SELECT COUNT(*) FROM unidades_brincolines u WHERE u.model_id = m.id AND u.status = 'available') AS current_available,
                (SELECT COALESCE(SUM(r.quantity), 0) FROM reservas_brincolines r
                    WHERE r.model_id = m.id AND r.rental_date = ? AND r.status = 'reserved') AS reserved_count
            FROM modelos_brincolines m
            WHERE m.active = TRUE
            ORDER BY m.name`, [rentalDate])
        const models = await attachModelImages(modelRows)
        const catalog = models.map(model => ({
            ...model,
            available_units: Math.max(0, Number(model.current_available) - Number(model.reserved_count))
        }))
        return res.json({ date: rentalDate, models: catalog })
    } catch (error) {
        return fail(res, error, 'Error al consultar el catálogo de brincolines:')
    }
}

exports.getRentalConfiguration = async (req, res) => {
    try {
        const [settings, cancellationSettings] = await Promise.all([
            query(`SELECT CAST(setting_value AS DECIMAL(5,2)) AS guarantee_percent
                FROM configuracion_rentas WHERE setting_key='reservation_guarantee_percent' LIMIT 1`),
            query("SELECT setting_value FROM configuracion_rentas WHERE setting_key='inflatable_cancellation_lead_hours' LIMIT 1")
        ])
        const guaranteePercent = Number(settings[0] && settings[0].guarantee_percent)
        if (!Number.isFinite(guaranteePercent) || guaranteePercent <= 0 || guaranteePercent > 100) {
            throw httpError(500, 'El porcentaje de garantía no está configurado correctamente.')
        }
        const cancellationLeadHours = Number(cancellationSettings[0] && cancellationSettings[0].setting_value)
        if (!Number.isFinite(cancellationLeadHours) || cancellationLeadHours < 0) {
            throw httpError(500, 'El plazo de cancelación de brincolines no está configurado correctamente.')
        }
        return res.json({ guaranteePercent, cancellationLeadHours })
    } catch (error) {
        return fail(res, error, 'Error al consultar la política de garantía:')
    }
}

exports.getAdminInventory = async (req, res) => {
    try {
        const [modelRows, units, settings] = await Promise.all([
            query('SELECT * FROM modelos_brincolines ORDER BY name'),
            query(`SELECT u.id,u.model_id,u.asset_code,u.status,u.created_at,mt.status AS maintenance_status,
                    e.previous_status,e.new_status,e.reason,e.changed_at,e.changed_by,usuarios.name AS changed_by_name
                FROM unidades_brincolines u
                LEFT JOIN historial_unidades_brincolines e ON e.id = (
                    SELECT latest.id FROM historial_unidades_brincolines latest
                    WHERE latest.unit_id = u.id ORDER BY latest.changed_at DESC,latest.id DESC LIMIT 1
                )
                LEFT JOIN usuarios ON usuarios.id = e.changed_by
                LEFT JOIN tareas_mantenimiento_brincolines mt ON mt.id = (
                    SELECT latest_task.id FROM tareas_mantenimiento_brincolines latest_task
                    WHERE latest_task.unit_id=u.id
                    ORDER BY latest_task.created_at DESC,latest_task.id DESC LIMIT 1
                )
                ORDER BY u.model_id,u.asset_code`),
            query("SELECT setting_value FROM configuracion_rentas WHERE setting_key = 'inflatable_cancellation_lead_hours' LIMIT 1")
        ])
        const models = await attachModelImages(modelRows)
        return res.json({
            models,
            units,
            cancellationLeadHours: Number(settings[0] && settings[0].setting_value)
        })
    } catch (error) {
        return fail(res, error, 'Error al cargar el inventario de brincolines:')
    }
}

exports.createOrUpdateModel = async (req, res) => {
    let model
    try {
        model = normalizeModel(req.body || {})
        const rawId = req.params.id
        const id = rawId ? Number(rawId) : 0
        if (rawId && (!Number.isInteger(id) || id < 1)) return res.status(400).json({ error: 'Identificador de modelo inválido.' })
        const values = [
            model.name, model.description, model.width, model.length, model.height,
            model.requiredWidth, model.requiredLength, model.motors, model.connections,
            model.terrain, model.additional || null, decimal(model.dailyPrice)
        ]
        const modelId = await withTransaction(async connection => {
            let savedId = id
            if (id) {
                const existing = await queryOn(connection, 'SELECT id FROM modelos_brincolines WHERE id=? FOR UPDATE', [id])
                if (!existing.length) throw httpError(404, 'No se encontró el modelo de brincolín.')
                await queryOn(connection, `UPDATE modelos_brincolines SET name=?,description=?,width_m=?,length_m=?,height_m=?,
                    required_space_width_m=?,required_space_length_m=?,motor_count=?,connections_per_motor=?,
                    terrain_requirements=?,additional_requirements=?,daily_price=? WHERE id=?`, [...values, id])
            } else {
                const result = await queryOn(connection, `INSERT INTO modelos_brincolines
                    (name,description,width_m,length_m,height_m,required_space_width_m,required_space_length_m,motor_count,
                    connections_per_motor,terrain_requirements,additional_requirements,daily_price)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, values)
                savedId = result.insertId
            }
            await queryOn(connection, 'DELETE FROM imagenes_modelos_brincolines WHERE model_id=?', [savedId])
            for (const [index, imageUrl] of model.imageUrls.entries()) {
                await queryOn(connection, 'INSERT INTO imagenes_modelos_brincolines (model_id,image_order,image_url) VALUES (?,?,?)',
                    [savedId, index + 1, imageUrl])
            }
            return savedId
        })
        return res.status(id ? 200 : 201).json({
            id: modelId,
            message: id ? 'Ficha técnica actualizada.' : 'Modelo registrado.'
        })
    } catch (error) {
        return fail(res, error, 'Error al guardar el modelo de brincolín:')
    }
}

exports.setModelActive = async (req, res) => {
    const modelId = Number(req.params.id)
    const active = req.body && req.body.active
    if (!Number.isInteger(modelId) || modelId < 1 || typeof active !== 'boolean') {
        return res.status(400).json({ error: 'Modelo o estado inválido.' })
    }
    try {
        await withTransaction(async connection => {
            const models = await queryOn(connection, 'SELECT id FROM modelos_brincolines WHERE id=? FOR UPDATE', [modelId])
            if (!models.length) throw httpError(404, 'No se encontró el modelo de brincolín.')
            if (!active) {
                const pending = await queryOn(connection, `SELECT id FROM reservas_brincolines
                    WHERE model_id=? AND status IN ('reserved','confirmed') AND rental_date >= ? LIMIT 1`,
                [modelId, localDateString()])
                if (pending.length) throw httpError(409, 'No se puede desactivar un modelo con reservas pendientes o confirmadas.')
            }
            await queryOn(connection, 'UPDATE modelos_brincolines SET active=? WHERE id=?', [active, modelId])
        })
        return res.json({ message: active ? 'Modelo activado.' : 'Modelo desactivado.' })
    } catch (error) {
        return fail(res, error, 'Error al actualizar el estado del modelo:')
    }
}

exports.addUnits = async (req, res) => {
    const modelId = Number(req.params.id)
    const quantity = Number(req.body && req.body.quantity)
    if (!Number.isInteger(modelId) || modelId < 1 || !Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
        return res.status(400).json({ error: 'Selecciona una cantidad de equipos entre 1 y 100.' })
    }
    try {
        await withTransaction(async connection => {
            const model = await queryOn(connection, 'SELECT id FROM modelos_brincolines WHERE id=? FOR UPDATE', [modelId])
            if (!model.length) throw httpError(404, 'No se encontró el modelo de brincolín.')
            const existingUnits = await queryOn(connection, 'SELECT asset_code FROM unidades_brincolines WHERE model_id=?', [modelId])
            const existingCodes = new Set(existingUnits.map(unit => String(unit.asset_code).toUpperCase()))
            let nextCode = 1
            for (let index = 0; index < quantity; index += 1) {
                let code
                do {
                    code = `BRI-${modelId}-${String(nextCode).padStart(3, '0')}`
                    nextCode += 1
                } while (existingCodes.has(code.toUpperCase()))
                existingCodes.add(code.toUpperCase())
                await queryOn(connection, 'INSERT INTO unidades_brincolines (model_id,asset_code) VALUES (?,?)', [modelId, code])
            }
        })
        return res.status(201).json({ message: `${quantity} equipo(s) agregado(s) con identificador automático.` })
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'No se pudo asignar un identificador único a los equipos. Inténtalo de nuevo.' })
        return fail(res, error, 'Error al registrar equipos de brincolín:')
    }
}

exports.updateCancellationSetting = async (req, res) => {
    const rawHours = req.body && req.body.hours
    const hours = Number(rawHours)
    if (rawHours == null || String(rawHours).trim() === '' || !Number.isInteger(hours) || hours < 0 || hours > 8760) {
        return res.status(400).json({ error: 'La anticipación debe ser un número entero entre 0 y 8760 horas.' })
    }
    try {
        await query(`INSERT INTO configuracion_rentas (setting_key,setting_value,updated_by)
            VALUES ('inflatable_cancellation_lead_hours',?,?)
            ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value),updated_by=VALUES(updated_by)`,
        [String(hours), req.user.id])
        return res.json({ cancellationLeadHours: hours })
    } catch (error) {
        return fail(res, error, 'Error al actualizar la política de cancelación:')
    }
}

exports.listReservations = async (req, res) => {
    try {
        const today = localDateString()
        const reservations = await query(`SELECT r.*,costs.total_price,DATE_FORMAT(r.rental_date,'%Y-%m-%d') AS rental_date_iso,
                DATE_FORMAT(DATE_SUB(r.rental_date,INTERVAL 7 DAY),'%Y-%m-%d') AS liquidation_deadline,
                DATEDIFF(DATE_SUB(r.rental_date,INTERVAL 7 DAY),?) AS days_to_deadline,
                m.name AS model_name,usuarios.name AS created_by_name,
                link.event_reservation_id IS NOT NULL AS finance_is_combined,
        CASE WHEN link.event_reservation_id IS NULL THEN costs.total_price
            ELSE event_costs.total_cost END AS finance_total,
                CASE WHEN link.event_reservation_id IS NULL THEN
                    (SELECT COALESCE(SUM(p.amount),0) FROM pagos_reservas_brincolines p WHERE p.reservation_id=r.id)
            ELSE (SELECT COALESCE(SUM(p.amount),0) FROM pagos_reservas_eventos p
                WHERE p.reservation_id=link.event_reservation_id) END AS amount_paid,
                CASE WHEN link.event_reservation_id IS NULL THEN
                    (SELECT g.expected_amount FROM garantias_reservas_brincolines g WHERE g.reservation_id=r.id)
                    ELSE NULL END AS guarantee_expected,
                CASE WHEN link.event_reservation_id IS NULL THEN
                    (SELECT g.paid_amount FROM garantias_reservas_brincolines g WHERE g.reservation_id=r.id)
                    ELSE NULL END AS guarantee_paid,
                CASE WHEN link.event_reservation_id IS NULL THEN
                    COALESCE((SELECT SUM(i.retained_amount) FROM incidencias_garantias_brincolines i WHERE i.reservation_id=r.id),0)
                    ELSE NULL END AS guarantee_retained,
                CASE WHEN link.event_reservation_id IS NULL THEN
                    COALESCE((SELECT SUM(f.amount) FROM devoluciones_garantias_brincolines f WHERE f.reservation_id=r.id),0)
                    ELSE NULL END AS guarantee_refunded
            FROM reservas_brincolines r
            JOIN vista_costos_reservas_brincolines costs ON costs.reservation_id=r.id
            JOIN modelos_brincolines m ON m.id = r.model_id
            JOIN usuarios ON usuarios.id = r.created_by
            LEFT JOIN brincolines_reservas_eventos link ON link.inflatable_reservation_id=r.id
            LEFT JOIN vista_costos_reservas_eventos event_costs ON event_costs.reservation_id=link.event_reservation_id
            ${req.user.role === 'admin' ? '' : 'WHERE r.created_by = ?'}
            ORDER BY r.rental_date DESC,r.id DESC LIMIT 100`,
        req.user.role === 'admin' ? [today] : [today, req.user.id])
        const withFinancialStatus = reservations.map(reservation => {
            const total = decimal(reservation.finance_total == null ? reservation.total_price : reservation.finance_total)
            const paid = decimal(reservation.amount_paid || 0)
            const balance = decimal(Math.max(0, total - paid))
            const advanceRequired = decimal(total * 0.5)
            let paymentStatus = 'pending_advance'
            if (balance <= 0) paymentStatus = 'liquidated'
            else if (paid >= advanceRequired) {
                paymentStatus = Number(reservation.days_to_deadline) <= 0
                    ? 'liquidation_pending'
                    : 'advance_paid'
            }
            const guaranteePaid = Number(reservation.guarantee_paid || 0)
            const retained = Number(reservation.guarantee_retained || 0)
            const refunded = Number(reservation.guarantee_refunded || 0)
            let guaranteeStatus = 'pending'
            if (guaranteePaid > 0 && retained >= guaranteePaid) guaranteeStatus = 'fully_retained'
            else if (retained > 0) guaranteeStatus = 'partially_retained'
            else if (guaranteePaid > 0 && refunded >= guaranteePaid) guaranteeStatus = 'refunded'
            else if (guaranteePaid > 0) guaranteeStatus = 'paid'
            return {
                ...reservation,
                total_price: decimal(reservation.total_price),
                finance_is_combined: Number(reservation.finance_is_combined) === 1,
                finance_total: total,
                amount_paid: paid,
                balance,
                advance_required: advanceRequired,
                payment_status: paymentStatus,
                payment_alert: balance > 0 && Number(reservation.days_to_deadline) <= 10,
                guarantee: {
                    expected_amount: Number(reservation.guarantee_expected || 0),
                    paid_amount: guaranteePaid,
                    retained_amount: retained,
                    refunded_amount: refunded,
                    status: guaranteeStatus
                }
            }
        })
        res.set('Cache-Control', 'no-store')
        return res.json({ reservations: withFinancialStatus })
    } catch (error) {
        return fail(res, error, 'Error al consultar reservas de brincolines:')
    }
}

exports.createReservation = async (req, res) => {
    const body = req.body || {}
    const modelId = Number(body.modelId)
    const quantity = Number(body.quantity)
    const rentalDate = String(body.date || '')
    const customerName = String(body.customerName || '').trim()
    const customerPhone = String(body.customerPhone || '').trim()
    const termsAcceptance = String(body.termsAcceptance || '')
    const initialPaymentAmount = decimal(Number(body.initialPaymentAmount))
    const paymentMethod = String(body.paymentMethod || '')
    if (termsAcceptance !== TERMS_ACCEPTANCE) {
        return res.status(400).json({ error: 'Es necesario aceptar los términos y condiciones para registrar el apartado.' })
    }
    if (!Number.isInteger(modelId) || modelId < 1 || !positiveInteger(quantity) || quantity > 50 ||
        !validDate(rentalDate) || !customerName || customerName.length > 120 ||
        !customerPhone || customerPhone.length > 30 || !Number.isFinite(initialPaymentAmount) ||
        initialPaymentAmount < 0 || !['efectivo', 'tarjeta', 'transferencia'].includes(paymentMethod)) {
        return res.status(400).json({ error: 'Completa los datos del responsable, el pago inicial y el método de pago con valores válidos.' })
    }
    try {
        const reservation = await withTransaction(async connection => {
            const models = await queryOn(connection, 'SELECT * FROM modelos_brincolines WHERE id=? AND active=TRUE FOR UPDATE', [modelId])
            if (!models.length) throw httpError(409, 'El modelo ya no está activo.')
            const today = localDateString()
            const [dateRow] = await queryOn(connection, `SELECT ? AS today,
                    DATEDIFF(DATE_SUB(?,INTERVAL 7 DAY),?) AS days_to_deadline`, [today, rentalDate, today])
            if (rentalDate < dateRow.today) throw httpError(400, 'La fecha de renta no puede ser anterior a hoy.')
            const settingRows = await queryOn(connection, `SELECT CAST(setting_value AS DECIMAL(5,2)) AS guarantee_percent
                FROM configuracion_rentas WHERE setting_key='reservation_guarantee_percent' FOR UPDATE`)
            const guaranteePercent = Number(settingRows[0] && settingRows[0].guarantee_percent)
            if (!Number.isFinite(guaranteePercent) || guaranteePercent <= 0 || guaranteePercent > 100) {
                throw httpError(500, 'El porcentaje de garantía no está configurado correctamente.')
            }
            const [inventory] = await queryOn(connection, `SELECT COUNT(*) AS available_units
                FROM unidades_brincolines WHERE model_id=? AND status='available'`, [modelId])
            const [bookings] = await queryOn(connection, `SELECT COALESCE(SUM(quantity),0) AS reserved_count
                FROM reservas_brincolines WHERE model_id=? AND rental_date=? AND status='reserved'`, [modelId, rentalDate])
            const available = Math.max(0, Number(inventory.available_units) - Number(bookings.reserved_count))
            if (quantity > available) {
                throw httpError(409, `Stock insuficiente para esa fecha. Disponibles: ${available}.`)
            }
            const unitPrice = decimal(models[0].daily_price)
            const totalPrice = decimal(unitPrice * quantity)
            if (totalPrice > 99999999.99) throw httpError(400, 'El total de la renta excede el máximo permitido.')
            const advanceRequired = decimal(totalPrice * 0.5)
            const minimumPayment = Number(dateRow.days_to_deadline) <= 0 ? totalPrice : advanceRequired
            if (initialPaymentAmount < minimumPayment || initialPaymentAmount > totalPrice) {
                throw httpError(409, Number(dateRow.days_to_deadline) <= 0
                    ? `La liquidación debe cubrir el total de ${totalPrice.toFixed(2)}.`
                    : `El anticipo debe ser de al menos ${advanceRequired.toFixed(2)} y no superar el total de ${totalPrice.toFixed(2)}.`)
            }
            const reservationCode = `BRI-${rentalDate.replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`
            const result = await queryOn(connection, `INSERT INTO reservas_brincolines
                (reservation_code,model_id,created_by,customer_name,customer_phone,terms_acceptance,rental_date,quantity,unit_price)
                VALUES (?,?,?,?,?,?,?,?,?)`, [
                reservationCode, modelId, req.user.id, customerName, customerPhone, termsAcceptance, rentalDate, quantity, unitPrice
            ])
            const reservationId = result.insertId
            const advancePart = decimal(Math.min(initialPaymentAmount, advanceRequired))
            const liquidationPart = decimal(initialPaymentAmount - advancePart)
            if (advancePart > 0) {
                await queryOn(connection, `INSERT INTO pagos_reservas_brincolines
                    (reservation_id,amount,concept,payment_method,registered_by)
                    VALUES (?,?,'anticipo',?,?)`, [reservationId, advancePart, paymentMethod, req.user.id])
            }
            if (liquidationPart > 0) {
                await queryOn(connection, `INSERT INTO pagos_reservas_brincolines
                    (reservation_id,amount,concept,payment_method,registered_by)
                    VALUES (?,?,'liquidacion',?,?)`, [reservationId, liquidationPart, paymentMethod, req.user.id])
            }
            const expectedGuarantee = Math.max(0.01, decimal(totalPrice * guaranteePercent / 100))
            await queryOn(connection, `INSERT INTO garantias_reservas_brincolines
                (reservation_id,expected_amount) VALUES (?,?)`, [reservationId, expectedGuarantee])
            return {
                id: reservationId,
                reservationCode,
                quantity,
                unitPrice,
                totalPrice,
                amountPaid: initialPaymentAmount,
                balance: decimal(totalPrice - initialPaymentAmount),
                guaranteeAmount: expectedGuarantee
            }
        })
        return res.status(201).json({ message: 'Apartado registrado.', ...reservation })
    } catch (error) {
        return fail(res, error, 'Error al crear el apartado de brincolines:')
    }
}

exports.cancelReservation = async (req, res) => {
    const reservationId = Number(req.params.id)
    const reason = String(req.body && req.body.reason || '').trim()
    if (!Number.isInteger(reservationId) || reservationId < 1 || reason.length > 500) {
        return res.status(400).json({ error: 'Reserva o motivo inválido (máximo 500 caracteres).' })
    }
    try {
        const result = await withTransaction(async connection => {
            const rows = await queryOn(connection, `SELECT r.*,DATE_FORMAT(r.rental_date,'%Y-%m-%d') AS rental_date_iso
                FROM reservas_brincolines r WHERE r.id=? FOR UPDATE`, [reservationId])
            if (!rows.length) throw httpError(404, 'No se encontró la reserva.')
            const reservation = rows[0]
            if (reservation.status !== 'reserved') throw httpError(409, 'Solo se pueden cancelar reservas aún no entregadas.')
            if (req.user.role !== 'admin' && Number(reservation.created_by) !== Number(req.user.id)) {
                throw httpError(403, 'Solo puedes cancelar los apartados que registraste.')
            }
            const setting = await queryOn(connection, "SELECT setting_value FROM configuracion_rentas WHERE setting_key='inflatable_cancellation_lead_hours' LIMIT 1")
            const leadHours = Number(setting[0] && setting[0].setting_value)
            const rentalDayStart = new Date(`${reservation.rental_date_iso}T00:00:00`)
            const secondsUntil = Math.floor((rentalDayStart.getTime() - Date.now()) / 1000)
            const outsideWindow = secondsUntil < leadHours * 3600
            if (outsideWindow && req.user.role !== 'admin') {
                throw httpError(409, `La cancelación directa requiere al menos ${leadHours} horas de anticipación. Contacta al administrador.`)
            }
            if (req.user.role === 'admin' && !reason) {
                throw httpError(400, 'El administrador debe registrar el motivo de la cancelación.')
            }
            const linkedEvents = await queryOn(connection, `SELECT e.id
                FROM brincolines_reservas_eventos link
                JOIN reservas_eventos e ON e.id=link.event_reservation_id
                WHERE link.inflatable_reservation_id=? FOR UPDATE`, [reservationId])
            let linkedEventCost = null
            if (linkedEvents.length) {
                const costs = await queryOn(connection, `SELECT total_cost,inflatable_cost
                    FROM vista_costos_reservas_eventos WHERE reservation_id=?`, [linkedEvents[0].id])
                linkedEventCost = costs[0]
            }
            await queryOn(connection, `UPDATE reservas_brincolines
                SET status='cancelled',cancelled_by=?,cancelled_at=NOW(),cancellation_reason=?,cancellation_override=?
                WHERE id=? AND status='reserved'`, [
                req.user.id, reason || null, outsideWindow && req.user.role === 'admin', reservationId
            ])
            if (linkedEvents.length) {
                const updatedCosts = await queryOn(connection, `SELECT total_cost
                    FROM vista_costos_reservas_eventos WHERE reservation_id=?`, [linkedEvents[0].id])
                const totalCost = decimal(updatedCosts[0].total_cost)
                const guarantees = await queryOn(connection, `SELECT expected_amount,paid_amount
                    FROM garantias_reservas_eventos WHERE reservation_id=? FOR UPDATE`, [linkedEvents[0].id])
                if (guarantees.length && Number(guarantees[0].paid_amount) === 0) {
                    const oldTotal = Number(linkedEventCost.total_cost)
                    const configuredRate = oldTotal > 0 ? Number(guarantees[0].expected_amount) / oldTotal : 0
                    await queryOn(connection, `UPDATE garantias_reservas_eventos SET expected_amount=?
                        WHERE reservation_id=?`, [Math.max(0.01, decimal(totalCost * configuredRate)), linkedEvents[0].id])
                }
            }
            return { override: outsideWindow && req.user.role === 'admin', linkedEvent: linkedEvents.length > 0 }
        })
        return res.json({
            message: result.linkedEvent
                ? 'Brincolín cancelado y liberado; el apartado del salón se conservó y su total fue actualizado.'
                : 'Reserva cancelada y unidades liberadas.',
            exception: result.override
        })
    } catch (error) {
        return fail(res, error, 'Error al cancelar el apartado de brincolines:')
    }
}

exports.markDelivered = async (req, res) => {
    const reservationId = Number(req.params.id)
    if (!Number.isInteger(reservationId) || reservationId < 1) return res.status(400).json({ error: 'Reserva inválida.' })
    try {
        await withTransaction(async connection => {
            const rows = await queryOn(connection, `SELECT r.*,DATE_FORMAT(r.rental_date,'%Y-%m-%d') AS rental_date_iso
                FROM reservas_brincolines r WHERE r.id=? FOR UPDATE`, [reservationId])
            if (!rows.length) throw httpError(404, 'No se encontró la reserva.')
            const reservation = rows[0]
            if (reservation.status !== 'reserved') throw httpError(409, 'La reserva no está pendiente de entrega.')
            if (reservation.rental_date_iso > localDateString()) {
                throw httpError(409, 'La entrega no se puede registrar antes de la fecha reservada.')
            }
            await queryOn(connection, 'SELECT id FROM modelos_brincolines WHERE id=? FOR UPDATE', [reservation.model_id])
            const units = await queryOn(connection, `SELECT id,asset_code FROM unidades_brincolines
                WHERE model_id=? AND status='available' ORDER BY id LIMIT ? FOR UPDATE`, [reservation.model_id, reservation.quantity])
            if (units.length < reservation.quantity) throw httpError(409, 'No hay suficientes equipos disponibles para registrar la entrega.')
            for (const unit of units) {
                await queryOn(connection, 'INSERT INTO unidades_reservas_brincolines (reservation_id,unit_id) VALUES (?,?)', [reservation.id, unit.id])
                await queryOn(connection, `UPDATE unidades_brincolines SET status='rented' WHERE id=? AND status='available'`, [unit.id])
                await queryOn(connection, `INSERT INTO historial_unidades_brincolines
                    (unit_id,reservation_id,previous_status,new_status,changed_by,reason)
                    VALUES (?,?,'available','rented',?,'Entrega registrada')`, [unit.id, reservation.id, req.user.id])
            }
            await queryOn(connection, "UPDATE reservas_brincolines SET status='confirmed' WHERE id=?", [reservation.id])
        })
        return res.json({ message: 'Entrega registrada; los equipos ahora están rentados.' })
    } catch (error) {
        return fail(res, error, 'Error al registrar la entrega de brincolines:')
    }
}

exports.markCollected = async (req, res) => {
    const reservationId = Number(req.params.id)
    if (!Number.isInteger(reservationId) || reservationId < 1) return res.status(400).json({ error: 'Reserva inválida.' })
    try {
        await withTransaction(async connection => {
            const rows = await queryOn(connection, `SELECT r.*,DATE_FORMAT(r.rental_date,'%Y-%m-%d') AS rental_date_iso
                FROM reservas_brincolines r WHERE r.id=? FOR UPDATE`, [reservationId])
            if (!rows.length) throw httpError(404, 'No se encontró la reserva.')
            if (rows[0].status !== 'confirmed') throw httpError(409, 'Solo se puede registrar la recogida de una reserva entregada.')
            if (req.user.role === 'limpieza' && rows[0].rental_date_iso >= localDateString()) {
                throw httpError(409, 'El brincolín solo se puede recoger después de la fecha de renta.')
            }
            const units = await queryOn(connection, `SELECT u.id FROM unidades_reservas_brincolines ru
                JOIN unidades_brincolines u ON u.id=ru.unit_id
                WHERE ru.reservation_id=? AND u.status='rented' FOR UPDATE`, [reservationId])
            if (units.length !== Number(rows[0].quantity)) throw httpError(409, 'El estado de los equipos no coincide con esta reserva.')
            for (const unit of units) {
                await queryOn(connection, "UPDATE unidades_brincolines SET status='inspection' WHERE id=?", [unit.id])
                await queryOn(connection, `INSERT INTO historial_unidades_brincolines
                    (unit_id,reservation_id,previous_status,new_status,changed_by,reason)
                    VALUES (?,?,'rented','inspection',?,'Recogida registrada; pendiente de lavado e inspección')`,
                [unit.id, reservationId, req.user.id])
                await queryOn(connection, 'INSERT INTO tareas_mantenimiento_brincolines (reservation_id,unit_id) VALUES (?,?)', [reservationId, unit.id])
            }
            await queryOn(connection, "UPDATE reservas_brincolines SET status='completed' WHERE id=?", [reservationId])
        })
        return res.json({ message: 'Recogida registrada; los equipos están en lavado/inspección.' })
    } catch (error) {
        return fail(res, error, 'Error al registrar la recogida de brincolines:')
    }
}

exports.approveInspection = async (req, res) => {
    const unitId = Number(req.params.id)
    const reason = String(req.body && req.body.reason || '').trim()
    if (!Number.isInteger(unitId) || unitId < 1 || reason.length > 500) {
        return res.status(400).json({ error: 'Equipo o motivo de inspección inválido.' })
    }
    try {
        await withTransaction(async connection => {
            const maintenanceTasks = await queryOn(connection, `SELECT id,status FROM tareas_mantenimiento_brincolines
                WHERE unit_id=? ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE`, [unitId])
            if (!maintenanceTasks.length || maintenanceTasks[0].status !== 'completed') {
                throw httpError(409, 'La limpieza debe finalizar antes de aprobar la inspección.')
            }
            const units = await queryOn(connection, "SELECT id FROM unidades_brincolines WHERE id=? AND status='inspection' FOR UPDATE", [unitId])
            if (!units.length) throw httpError(409, 'El equipo no está pendiente de inspección.')
            await queryOn(connection, `UPDATE tareas_mantenimiento_brincolines
                SET status='completed',note=COALESCE(note,?),started_by=COALESCE(started_by,?),
                    started_at=COALESCE(started_at,NOW()),finished_by=?,finished_at=NOW()
                WHERE unit_id=? AND status IN ('pending','in_progress')`,
            [reason || 'Mantenimiento aprobado por administración', req.user.id, req.user.id, unitId])
            await queryOn(connection, "UPDATE unidades_brincolines SET status='available' WHERE id=?", [unitId])
            await queryOn(connection, `INSERT INTO historial_unidades_brincolines
                (unit_id,previous_status,new_status,changed_by,reason)
                VALUES (?,'inspection','available',?,?)`,
            [unitId, req.user.id, reason || 'Limpieza e inspección aprobadas'])
        })
        return res.json({ message: 'Inspección aprobada; el equipo vuelve a estar disponible.' })
    } catch (error) {
        return fail(res, error, 'Error al aprobar la inspección del equipo:')
    }
}
