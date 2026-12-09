const conexion = require('../database/db')
const rentalController = require('./rentalController')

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
const localDateString = () => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}
const fail = (res, error, context) => {
    if (error.status) return res.status(error.status).json({ error: error.message })
    console.error(context, error)
    return res.status(500).json({ error: 'No se pudo procesar la solicitud de limpieza.' })
}

exports.renderPage = (req, res) => res.render('seccion_limpieza', { user: req.user })

exports.getTasks = async (req, res) => {
    const filter = ['todos', 'salones', 'brincolines', 'combinados'].includes(req.query.filter)
        ? req.query.filter
        : 'todos'
    try {
        await rentalController.ensureRoomMaintenanceTasks()
        const [roomTasks, inflatableTasks, links, pickups] = await Promise.all([
            query(`SELECT t.id,t.reservation_id,t.status,t.note,
                    DATE_FORMAT(t.started_at,'%Y-%m-%d %H:%i') AS started_at,
                    DATE_FORMAT(e.event_date,'%Y-%m-%d') AS event_date,rooms.name AS room_name
                FROM tareas_mantenimiento_salones t
                JOIN reservas_eventos e ON e.id=t.reservation_id
                JOIN salones_eventos rooms ON rooms.id=t.room_id
                WHERE t.status IN ('pending','in_progress')
                ORDER BY e.event_date,e.end_time,t.id`),
            query(`SELECT t.id,t.reservation_id,t.unit_id,t.status,t.note,
                    DATE_FORMAT(t.started_at,'%Y-%m-%d %H:%i') AS started_at,
                    DATE_FORMAT(r.rental_date,'%Y-%m-%d') AS rental_date,
                    models.name AS model_name,units.asset_code
                FROM tareas_mantenimiento_brincolines t
                JOIN reservas_brincolines r ON r.id=t.reservation_id
                JOIN unidades_brincolines units ON units.id=t.unit_id
                JOIN modelos_brincolines models ON models.id=units.model_id
                WHERE t.status IN ('pending','in_progress')
                ORDER BY r.rental_date,models.name,units.asset_code,t.id`),
            query('SELECT event_reservation_id,inflatable_reservation_id FROM brincolines_reservas_eventos'),
            query(`SELECT r.id,r.reservation_code,r.customer_name,r.quantity,
                    DATE_FORMAT(r.rental_date,'%Y-%m-%d') AS rental_date,
                    models.name AS model_name,link.event_reservation_id,rooms.name AS room_name,
                    GROUP_CONCAT(units.asset_code ORDER BY units.asset_code SEPARATOR ', ') AS asset_codes
                FROM reservas_brincolines r
                JOIN modelos_brincolines models ON models.id=r.model_id
                JOIN unidades_reservas_brincolines assignments ON assignments.reservation_id=r.id
                JOIN unidades_brincolines units ON units.id=assignments.unit_id AND units.status='rented'
                LEFT JOIN brincolines_reservas_eventos link ON link.inflatable_reservation_id=r.id
                LEFT JOIN reservas_eventos events ON events.id=link.event_reservation_id
                LEFT JOIN salones_eventos rooms ON rooms.id=events.room_id
                WHERE r.status='confirmed' AND r.rental_date < ?
                GROUP BY r.id,r.reservation_code,r.customer_name,r.quantity,r.rental_date,
                    models.name,link.event_reservation_id,rooms.name
                HAVING COUNT(DISTINCT units.id)=r.quantity
                ORDER BY r.rental_date,models.name,r.id`, [localDateString()])
        ])

        const roomByReservation = new Map(roomTasks.map(task => [Number(task.reservation_id), task]))
        const inflatableReservationToEvent = new Map(links.map(link => [
            Number(link.inflatable_reservation_id), Number(link.event_reservation_id)
        ]))
        const openInflatablesByEvent = new Map()
        for (const task of inflatableTasks) {
            const eventId = inflatableReservationToEvent.get(Number(task.reservation_id))
            if (!eventId || !roomByReservation.has(eventId)) continue
            const grouped = openInflatablesByEvent.get(eventId) || []
            grouped.push(task)
            openInflatablesByEvent.set(eventId, grouped)
        }

        const pairedRooms = new Set()
        const pairedInflatables = new Set()
        const combinedTasks = []
        for (const [eventId, units] of openInflatablesByEvent) {
            const room = roomByReservation.get(eventId)
            if (!room || !units.length) continue
            pairedRooms.add(Number(room.id))
            units.forEach(task => pairedInflatables.add(Number(task.id)))
            combinedTasks.push({
                type: 'combinado',
                id: eventId,
                status: units.some(task => task.status === 'pending') || room.status === 'pending' ? 'pending' : 'in_progress',
                eventDate: room.event_date,
                roomName: room.room_name,
                inflatables: units.map(task => ({
                    modelName: task.model_name,
                    assetCode: task.asset_code,
                    status: task.status
                }))
            })
        }

        const standaloneRooms = roomTasks
            .filter(task => !pairedRooms.has(Number(task.id)))
            .map(task => ({
                type: 'salon',
                id: Number(task.id),
                status: task.status,
                eventDate: task.event_date,
                roomName: task.room_name
            }))
        const standaloneInflatables = inflatableTasks
            .filter(task => !pairedInflatables.has(Number(task.id)))
            .map(task => ({
                type: 'brincolin',
                id: Number(task.id),
                status: task.status,
                eventDate: task.rental_date,
                modelName: task.model_name,
                assetCode: task.asset_code
            }))
        const pickupTasks = pickups.map(reservation => ({
            type: 'recoger',
            id: Number(reservation.id),
            status: 'pending',
            eventDate: reservation.rental_date,
            modelName: reservation.model_name,
            assetCodes: reservation.asset_codes,
            customerName: reservation.customer_name,
            reservationCode: reservation.reservation_code,
            roomName: reservation.room_name,
            isCombined: reservation.event_reservation_id != null
        }))

        const tasks = filter === 'salones'
            ? standaloneRooms
            : filter === 'brincolines'
                ? standaloneInflatables
                : filter === 'combinados'
                    ? combinedTasks
                    : [...combinedTasks, ...standaloneRooms, ...standaloneInflatables]
        const visiblePickups = pickupTasks.filter(task => {
            if (filter === 'salones') return false
            if (filter === 'brincolines') return !task.isCombined
            if (filter === 'combinados') return task.isCombined
            return true
        })
        res.set('Cache-Control', 'no-store')
        return res.json({ tasks: [...visiblePickups, ...tasks] })
    } catch (error) {
        return fail(res, error, 'Error al cargar las tareas de limpieza:')
    }
}

const startIndividualTask = async (connection, type, id, userId) => {
    const table = type === 'salon' ? 'tareas_mantenimiento_salones' : 'tareas_mantenimiento_brincolines'
    const rows = await queryOn(connection, `SELECT id,status FROM ${table} WHERE id=? FOR UPDATE`, [id])
    if (!rows.length) throw httpError(404, 'No se encontró la tarea de mantenimiento.')
    if (rows[0].status !== 'pending') throw httpError(409, 'La tarea ya no está pendiente de inicio.')
    await queryOn(connection, `UPDATE ${table}
        SET status='in_progress',started_by=?,started_at=NOW() WHERE id=? AND status='pending'`, [userId, id])
}

exports.startMaintenance = async (req, res) => {
    const type = String(req.params.type || '')
    const id = Number(req.params.id)
    if (!['salon', 'brincolin', 'combinado'].includes(type) || !Number.isInteger(id) || id < 1) {
        return res.status(400).json({ error: 'Tipo o identificador de tarea inválido.' })
    }
    try {
        await withTransaction(async connection => {
            if (type !== 'combinado') {
                await startIndividualTask(connection, type, id, req.user.id)
                return
            }
            const rooms = await queryOn(connection, `SELECT id,status FROM tareas_mantenimiento_salones
                WHERE reservation_id=? AND status IN ('pending','in_progress') FOR UPDATE`, [id])
            if (!rooms.length) throw httpError(404, 'No se encontró la tarea combinada del salón.')
            const links = await queryOn(connection, `SELECT inflatable_reservation_id
                FROM brincolines_reservas_eventos WHERE event_reservation_id=? FOR UPDATE`, [id])
            if (!links.length) throw httpError(409, 'El apartado ya no tiene un brincolín asociado.')
            const bounceTasks = await queryOn(connection, `SELECT id,status FROM tareas_mantenimiento_brincolines
                WHERE reservation_id=? AND status IN ('pending','in_progress') FOR UPDATE`, [links[0].inflatable_reservation_id])
            if (!bounceTasks.length) throw httpError(409, 'No hay brincolines pendientes de mantenimiento para este apartado.')
            const pendingRoom = rooms.filter(task => task.status === 'pending')
            const pendingUnits = bounceTasks.filter(task => task.status === 'pending')
            if (!pendingRoom.length && !pendingUnits.length) throw httpError(409, 'El mantenimiento combinado ya fue iniciado.')
            for (const task of pendingRoom) {
                await queryOn(connection, `UPDATE tareas_mantenimiento_salones
                    SET status='in_progress',started_by=?,started_at=NOW() WHERE id=?`, [req.user.id, task.id])
            }
            for (const task of pendingUnits) {
                await queryOn(connection, `UPDATE tareas_mantenimiento_brincolines
                    SET status='in_progress',started_by=?,started_at=NOW() WHERE id=?`, [req.user.id, task.id])
            }
        })
        return res.json({ message: 'Mantenimiento iniciado. Registra una nota antes de finalizar.' })
    } catch (error) {
        return fail(res, error, 'Error al iniciar el mantenimiento:')
    }
}

const finishInflatableTask = async (connection, task, userId, note) => {
    const units = await queryOn(connection, "SELECT id,status FROM unidades_brincolines WHERE id=? FOR UPDATE", [task.unit_id])
    if (!units.length || units[0].status !== 'inspection') {
        throw httpError(409, 'El brincolín ya no está pendiente de limpieza e inspección.')
    }
    await queryOn(connection, `UPDATE tareas_mantenimiento_brincolines
        SET status='completed',note=?,finished_by=?,finished_at=NOW()
        WHERE id=? AND status='in_progress'`, [note || null, userId, task.id])
    const updated = await queryOn(connection, "UPDATE unidades_brincolines SET status='available' WHERE id=? AND status='inspection'", [task.unit_id])
    if (updated.affectedRows !== 1) throw httpError(409, 'No se pudo devolver el brincolín al inventario.')
    await queryOn(connection, `INSERT INTO historial_unidades_brincolines
        (unit_id,reservation_id,previous_status,new_status,changed_by,reason)
        VALUES (?,?,'inspection','available',?,'Limpieza finalizada; equipo devuelto al inventario')`,
    [task.unit_id, task.reservation_id, userId])
}

exports.finishMaintenance = async (req, res) => {
    const type = String(req.params.type || '')
    const id = Number(req.params.id)
    const note = String(req.body && req.body.note || '').trim()
    if (!['salon', 'brincolin', 'combinado'].includes(type) || !Number.isInteger(id) || id < 1 || note.length > 1000) {
        return res.status(400).json({ error: 'Tipo, identificador o nota inválidos (máximo 1000 caracteres).' })
    }
    try {
        await withTransaction(async connection => {
            if (type === 'salon') {
                const tasks = await queryOn(connection, `SELECT id FROM tareas_mantenimiento_salones
                    WHERE id=? AND status='in_progress' FOR UPDATE`, [id])
                if (!tasks.length) throw httpError(409, 'Inicia el mantenimiento antes de finalizarlo.')
                await queryOn(connection, `UPDATE tareas_mantenimiento_salones
                    SET status='completed',note=?,finished_by=?,finished_at=NOW() WHERE id=?`,
                [note || null, req.user.id, id])
                return
            }
            if (type === 'brincolin') {
                const tasks = await queryOn(connection, `SELECT id,reservation_id,unit_id
                    FROM tareas_mantenimiento_brincolines WHERE id=? AND status='in_progress' FOR UPDATE`, [id])
                if (!tasks.length) throw httpError(409, 'Inicia el mantenimiento antes de finalizarlo.')
                await finishInflatableTask(connection, tasks[0], req.user.id, note)
                return
            }

            const rooms = await queryOn(connection, `SELECT id FROM tareas_mantenimiento_salones
                WHERE reservation_id=? AND status='in_progress' FOR UPDATE`, [id])
            if (!rooms.length) throw httpError(409, 'Inicia el mantenimiento combinado antes de finalizarlo.')
            const links = await queryOn(connection, `SELECT inflatable_reservation_id
                FROM brincolines_reservas_eventos WHERE event_reservation_id=? FOR UPDATE`, [id])
            if (!links.length) throw httpError(409, 'El apartado ya no tiene un brincolín asociado.')
            const bounceTasks = await queryOn(connection, `SELECT id,reservation_id,unit_id,status
                FROM tareas_mantenimiento_brincolines WHERE reservation_id=? AND status IN ('pending','in_progress') FOR UPDATE`,
            [links[0].inflatable_reservation_id])
            if (!bounceTasks.length || bounceTasks.some(task => task.status !== 'in_progress')) {
                throw httpError(409, 'Inicia el mantenimiento de todos los equipos asociados antes de finalizar.')
            }
            for (const task of bounceTasks) await finishInflatableTask(connection, task, req.user.id, note)
            await queryOn(connection, `UPDATE tareas_mantenimiento_salones
                SET status='completed',note=?,finished_by=?,finished_at=NOW() WHERE id=?`,
            [note || null, req.user.id, rooms[0].id])
        })
        const message = type === 'salon'
            ? 'Limpieza del salón finalizada.'
            : 'Limpieza finalizada. El brincolín volvió al inventario.'
        return res.json({ message })
    } catch (error) {
        return fail(res, error, 'Error al finalizar la limpieza:')
    }
}
