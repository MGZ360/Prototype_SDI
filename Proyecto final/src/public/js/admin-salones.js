const profileBase = document.body.dataset.profileBase || ''
const messageArea = document.querySelector('#roomMessage')
const escapeHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character])
const formatMoney = value => new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN'
}).format(Number(value || 0))

function showMessage(message, type = 'success') {
    messageArea.textContent = message
    messageArea.className = `alert alert-${type}`
}

async function requestJson(url, options) {
    const response = await fetch(`${profileBase}${url}`, options)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'No se pudo completar la operación.')
    return data
}

function resetRoomForm() {
    document.querySelector('#roomForm').reset()
    document.querySelector('#roomId').value = ''
    document.querySelector('#room-form-heading').textContent = 'Agregar salón'
    document.querySelector('#saveRoom').textContent = 'Guardar salón'
}

function renderRooms(rooms) {
    document.querySelector('#roomList').innerHTML = rooms.map(room => {
        const active = Boolean(room.active)
        const amenities = Array.isArray(room.amenities) ? room.amenities : []
        const maintenanceCount = Number(room.open_maintenance_count || 0)
        return `<article class="card">
          <div class="card-body">
            <div class="d-flex flex-wrap justify-content-between align-items-start gap-2">
              <div>
                <h3 class="h6 mb-1">${escapeHtml(room.name)}</h3>
                <div class="small text-secondary">${Number(room.capacity)} personas · Categoría ${escapeHtml(room.size_category)} · ${formatMoney(room.base_price)} por evento</div>
              </div>
              <div class="d-flex gap-2">
                <span class="badge ${active ? 'text-bg-success' : 'text-bg-secondary'}">${active ? 'Activo' : 'Temporalmente fuera de servicio'}</span>
                ${maintenanceCount ? `<span class="badge text-bg-warning">${maintenanceCount} tarea(s) de limpieza</span>` : ''}
              </div>
            </div>
            ${amenities.length ? `<div class="small mt-2">${amenities.map(item => `<span class="badge text-bg-light border me-1">${escapeHtml(item)}</span>`).join('')}</div>` : ''}
            <div class="d-flex flex-wrap gap-2 mt-3">
              <button class="btn btn-sm btn-outline-primary" type="button" data-edit-room="${Number(room.id)}">Editar</button>
              <button class="btn btn-sm ${active ? 'btn-outline-danger' : 'btn-outline-success'}" type="button" data-toggle-room="${Number(room.id)}" data-active="${active ? 'true' : 'false'}">${active ? 'Quitar temporalmente' : 'Reactivar'}</button>
            </div>
          </div>
        </article>`
    }).join('') || '<p class="text-secondary mb-0">No hay salones registrados.</p>'

    document.querySelector('#roomList').dataset.rooms = JSON.stringify(rooms)
}

function renderMaintenance(tasks) {
    document.querySelector('#maintenanceList').innerHTML = tasks.map(task => `
      <tr>
        <th scope="row">${escapeHtml(task.room_name)}</th>
        <td>${escapeHtml(task.event_date)}</td>
        <td><span class="badge ${task.status === 'in_progress' ? 'text-bg-primary' : 'text-bg-warning'}">${task.status === 'in_progress' ? 'En limpieza / mantenimiento' : 'Pendiente de limpieza'}</span></td>
        <td>${escapeHtml(task.note || 'Sin observaciones')}</td>
        <td>${escapeHtml(task.started_at || 'Aún no inicia')}</td>
      </tr>`).join('') || '<tr><td colspan="5" class="text-center text-secondary">No hay salones pendientes de limpieza o mantenimiento.</td></tr>'
}

async function loadInventory() {
    const data = await requestJson('/api/admin/salones/inventario')
    renderRooms(data.rooms)
    renderMaintenance(data.maintenance)
}

document.querySelector('#roomForm').addEventListener('submit', async event => {
    event.preventDefault()
    if (!event.currentTarget.reportValidity()) return
    const roomId = document.querySelector('#roomId').value
    const payload = {
        name: document.querySelector('#roomName').value.trim(),
        capacity: Number(document.querySelector('#roomCapacity').value),
        sizeCategory: document.querySelector('#roomCategory').value,
        basePrice: Number(document.querySelector('#roomPrice').value),
        imageUrl: document.querySelector('#roomImage').value.trim(),
        amenities: document.querySelector('#roomAmenities').value.trim()
    }
    try {
        const result = await requestJson(
            roomId ? `/api/admin/salones/${roomId}` : '/api/admin/salones',
            {
                method: roomId ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            }
        )
        showMessage(result.message)
        resetRoomForm()
        await loadInventory()
    } catch (error) {
        showMessage(error.message, 'danger')
    }
})

document.querySelector('#resetRoomForm').addEventListener('click', resetRoomForm)
document.querySelector('#refreshRooms').addEventListener('click', () => {
    loadInventory().catch(error => showMessage(error.message, 'danger'))
})

document.querySelector('#roomList').addEventListener('click', async event => {
    const button = event.target.closest('button[data-edit-room], button[data-toggle-room]')
    if (!button) return
    const rooms = JSON.parse(document.querySelector('#roomList').dataset.rooms || '[]')
    if (button.hasAttribute('data-edit-room')) {
        const room = rooms.find(item => Number(item.id) === Number(button.dataset.editRoom))
        if (!room) return
        document.querySelector('#roomId').value = room.id
        document.querySelector('#roomName').value = room.name
        document.querySelector('#roomCapacity').value = room.capacity
        document.querySelector('#roomCategory').value = room.size_category
        document.querySelector('#roomPrice').value = room.base_price
        document.querySelector('#roomImage').value = room.image_url || ''
        document.querySelector('#roomAmenities').value = (Array.isArray(room.amenities) ? room.amenities : []).join('; ')
        document.querySelector('#room-form-heading').textContent = `Editar: ${room.name}`
        document.querySelector('#saveRoom').textContent = 'Actualizar salón'
        document.querySelector('#roomForm').scrollIntoView({ behavior: 'smooth', block: 'start' })
        return
    }

    const active = button.dataset.active !== 'true'
    if (!active && !window.confirm('¿Quitar temporalmente este salón del catálogo de renta?')) return
    try {
        const result = await requestJson(`/api/admin/salones/${Number(button.dataset.toggleRoom)}/activo`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ active })
        })
        showMessage(result.message)
        await loadInventory()
    } catch (error) {
        showMessage(error.message, 'danger')
    }
})

loadInventory().catch(error => showMessage(error.message, 'danger'))
