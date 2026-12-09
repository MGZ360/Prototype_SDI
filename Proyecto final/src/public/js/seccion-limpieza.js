const profileBase = document.body.dataset.profileBase || ''
const taskList = document.getElementById('taskList')
const escapeHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character])

function showToast(message) {
    const toast = document.getElementById('toast')
    toast.textContent = message
    toast.classList.add('show')
    clearTimeout(showToast.timeout)
    showToast.timeout = setTimeout(() => toast.classList.remove('show'), 4000)
}

async function requestJson(url, options) {
    const response = await fetch(url, options)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'No se pudo completar la solicitud.')
    return data
}

function renderTask(task) {
    const inProgress = task.status === 'in_progress'
    const isPickup = task.type === 'recoger'
    const itemTitle = task.type === 'salon'
        ? `Salón: ${escapeHtml(task.roomName)}`
        : task.type === 'brincolin'
            ? `Brincolín: ${escapeHtml(task.modelName)}`
            : isPickup
                ? `Recogida de brincolín: ${escapeHtml(task.modelName)}`
                : `Salón: ${escapeHtml(task.roomName)} + brincolín`
    const details = isPickup
        ? `<div class="maintenance-meta">Folio ${escapeHtml(task.reservationCode)} · Cliente: ${escapeHtml(task.customerName)} · Equipo(s): ${escapeHtml(task.assetCodes)}${task.isCombined ? ` · Salón: ${escapeHtml(task.roomName)}` : ''}</div>`
        : task.type === 'combinado'
        ? `<ul class="maintenance-equipment">${task.inflatables.map(item =>
            `<li>${escapeHtml(item.modelName)} — equipo ${escapeHtml(item.assetCode)}</li>`
        ).join('')}</ul>`
        : task.type === 'brincolin'
            ? `<div class="maintenance-meta">Equipo ${escapeHtml(task.assetCode)}</div>`
            : ''
    const action = isPickup
        ? `<button class="btn btn-primary w-100" type="button" data-action="recoger" data-id="${Number(task.id)}">Recoger brincolin</button>`
        : inProgress
            ? `<label class="form-label" for="note-${escapeHtml(task.type)}-${Number(task.id)}">Nota u observación</label>
               <textarea id="note-${escapeHtml(task.type)}-${Number(task.id)}" class="form-control maintenance-note" maxlength="1000" placeholder="Describe el estado o cualquier observación del mantenimiento."></textarea>
               <button class="btn btn-success w-100 mt-3" type="button" data-action="finalizar" data-type="${escapeHtml(task.type)}" data-id="${Number(task.id)}">Finalizada Limpieza</button>`
            : `<button class="btn btn-primary w-100" type="button" data-action="iniciar" data-type="${escapeHtml(task.type)}" data-id="${Number(task.id)}">Iniciar mantenimiento</button>`
    return `<article class="maintenance-card ${inProgress ? 'in-progress' : ''}">
      <div class="d-flex justify-content-between align-items-start gap-2">
        <h2>${itemTitle}</h2>
        <span class="badge ${inProgress ? 'text-bg-primary' : 'text-bg-warning'}">${isPickup ? 'Pendiente de recogida' : inProgress ? 'En mantenimiento' : 'Pendiente'}</span>
      </div>
      <div class="maintenance-meta">Fecha: ${escapeHtml(task.eventDate || 'No especificada')}</div>
      ${details}
      ${action}
    </article>`
}

async function loadTasks() {
    const filter = document.getElementById('taskFilter').value
    taskList.innerHTML = '<div class="empty-state">Cargando mantenimientos…</div>'
    const data = await requestJson(`${profileBase}/api/limpieza/tareas?filter=${encodeURIComponent(filter)}`, { cache: 'no-store' })
    document.getElementById('taskCount').textContent = `${data.tasks.length} tarea(s)`
    taskList.innerHTML = data.tasks.map(renderTask).join('') ||
        '<div class="empty-state">No hay elementos pendientes de limpieza para este filtro.</div>'
}

document.getElementById('taskFilter').addEventListener('change', () => {
    loadTasks().catch(error => showToast(error.message))
})
document.getElementById('refreshTasks').addEventListener('click', () => {
    loadTasks().catch(error => showToast(error.message))
})
taskList.addEventListener('click', async event => {
    const button = event.target.closest('[data-action]')
    if (!button) return
    const action = button.dataset.action
    const type = button.dataset.type
    const id = Number(button.dataset.id)
    const note = action === 'finalizar'
        ? document.getElementById(`note-${type}-${id}`).value.trim()
        : ''
    button.disabled = true
    try {
        const actionUrl = action === 'recoger'
            ? `${profileBase}/api/brincolines/reservas/${id}/recogida`
            : `${profileBase}/api/limpieza/tareas/${type}/${id}/${action}`
        const result = await requestJson(actionUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ note })
        })
        showToast(result.message)
        await loadTasks()
    } catch (error) {
        button.disabled = false
        showToast(error.message)
    }
})

loadTasks().catch(error => showToast(error.message))
