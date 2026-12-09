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
const fail = (res, error, context) => {
    if (error.status) return res.status(error.status).json({ error: error.message })
    console.error(context, error)
    return res.status(500).json({ error: 'No se pudo procesar la administración de salones.' })
}

const normalizeRoom = body => {
    const rawBasePrice = body.basePrice
    const room = {
        name: String(body.name || '').trim(),
        capacity: Number(body.capacity),
        sizeCategory: String(body.sizeCategory || ''),
        basePrice: Number(body.basePrice),
        imageUrl: String(body.imageUrl || '').trim(),
        amenities: [...new Set(String(body.amenities || '').split(';').map(item => item.trim()).filter(Boolean))]
    }
    if (!room.name || room.name.length > 100 ||
        !Number.isInteger(room.capacity) || room.capacity < 1 || room.capacity > 2147483647 ||
        !['chico', 'mediano', 'grande'].includes(room.sizeCategory) ||
        rawBasePrice == null || String(rawBasePrice).trim() === '' ||
        !Number.isFinite(room.basePrice) || room.basePrice < 0 || room.basePrice > 99999999.99 ||
        room.amenities.some(amenity => amenity.length > 255) || room.amenities.length > 50 || room.imageUrl.length > 500 ||
        (room.imageUrl && (!/^https?:\/\/[^"'<>\\\s]+$/i.test(room.imageUrl)))) {
        throw httpError(400, 'Completa un nombre, aforo, categoría, precio y datos de salón válidos.')
    }
    return room
}

const attachAmenities = async rooms => {
    if (!rooms.length) return rooms
    const ids = rooms.map(room => room.id)
    const rows = await query('SELECT room_id,amenity FROM amenidades_salones WHERE room_id IN (?) ORDER BY amenity', [ids])
    const amenitiesByRoom = new Map(rooms.map(room => [String(room.id), []]))
    for (const row of rows) amenitiesByRoom.get(String(row.room_id)).push(row.amenity)
    return rooms.map(room => ({ ...room, amenities: amenitiesByRoom.get(String(room.id)) || [] }))
}

exports.renderPage = (req, res) => res.render('admin-salones', { user: req.user })

exports.getInventory = async (req, res) => {
    try {
        await rentalController.ensureRoomMaintenanceTasks()
        const [roomRows, maintenance] = await Promise.all([
            query(`SELECT r.*,
                    (SELECT COUNT(*) FROM tareas_mantenimiento_salones t
                     WHERE t.room_id=r.id AND t.status IN ('pending','in_progress')) AS open_maintenance_count
                FROM salones_eventos r
                ORDER BY r.active DESC,r.capacity,r.name`),
            query(`SELECT t.id,t.room_id,t.status,t.note,
                    DATE_FORMAT(e.event_date,'%Y-%m-%d') AS event_date,
                    DATE_FORMAT(t.started_at,'%Y-%m-%d %H:%i') AS started_at,
                    rooms.name AS room_name
                FROM tareas_mantenimiento_salones t
                JOIN reservas_eventos e ON e.id=t.reservation_id
                JOIN salones_eventos rooms ON rooms.id=t.room_id
                WHERE t.status IN ('pending','in_progress')
                ORDER BY e.event_date,rooms.name,t.id`)
        ])
        const rooms = await attachAmenities(roomRows)
        return res.json({ rooms, maintenance })
    } catch (error) {
        return fail(res, error, 'Error al cargar el inventario de salones:')
    }
}

exports.saveRoom = async (req, res) => {
    const rawId = req.params.id
    const id = rawId ? Number(rawId) : 0
    if (rawId && (!Number.isInteger(id) || id < 1)) {
        return res.status(400).json({ error: 'Identificador de salón inválido.' })
    }

    try {
        const room = normalizeRoom(req.body || {})
        const roomId = await withTransaction(async connection => {
            let savedId = id
            const values = [room.name, room.capacity, room.sizeCategory, room.basePrice, room.imageUrl || null]
            if (id) {
                const existing = await queryOn(connection, 'SELECT id FROM salones_eventos WHERE id=? FOR UPDATE', [id])
                if (!existing.length) throw httpError(404, 'No se encontró el salón.')
                await queryOn(connection, `UPDATE salones_eventos
                    SET name=?,capacity=?,size_category=?,base_price=?,image_url=? WHERE id=?`, [...values, id])
            } else {
                const result = await queryOn(connection, `INSERT INTO salones_eventos
                    (name,capacity,size_category,base_price,image_url) VALUES (?,?,?,?,?)`, values)
                savedId = result.insertId
            }
            await queryOn(connection, 'DELETE FROM amenidades_salones WHERE room_id=?', [savedId])
            for (const amenity of room.amenities) {
                await queryOn(connection, 'INSERT INTO amenidades_salones (room_id,amenity) VALUES (?,?)', [savedId, amenity])
            }
            return savedId
        })
        return res.status(id ? 200 : 201).json({
            id: roomId,
            message: id ? 'Salón actualizado correctamente.' : 'Salón registrado correctamente.'
        })
    } catch (error) {
        return fail(res, error, 'Error al guardar el salón:')
    }
}

exports.setRoomActive = async (req, res) => {
    const roomId = Number(req.params.id)
    const active = req.body && req.body.active
    if (!Number.isInteger(roomId) || roomId < 1 || typeof active !== 'boolean') {
        return res.status(400).json({ error: 'Salón o estado inválido.' })
    }
    try {
        await withTransaction(async connection => {
            const rooms = await queryOn(connection, 'SELECT id FROM salones_eventos WHERE id=? FOR UPDATE', [roomId])
            if (!rooms.length) throw httpError(404, 'No se encontró el salón.')
            if (!active) {
                const pending = await queryOn(connection, `SELECT id FROM reservas_eventos
                    WHERE room_id=? AND status IN ('reserved','confirmed') AND event_date>=CURDATE() LIMIT 1`, [roomId])
                if (pending.length) throw httpError(409, 'No se puede quitar temporalmente un salón con reservas pendientes o confirmadas.')
            }
            await queryOn(connection, 'UPDATE salones_eventos SET active=? WHERE id=?', [active, roomId])
        })
        return res.json({ message: active ? 'Salón reactivado.' : 'Salón quitado temporalmente.' })
    } catch (error) {
        return fail(res, error, 'Error al cambiar el estado del salón:')
    }
}
