const base = document.body.dataset.profileBase || ''
const isAdmin = document.body.dataset.isAdmin === 'true'
let models = []
let reservations = []
let selectedModelId = null
let dateToken = ''
let guaranteePercent = null
let cancellationLeadHours = null
let paymentAmountTouched = false
const termsAcceptanceText = 'Si estoy de acuerdo con los términos y condiciones'

const byId = id => document.getElementById(id)
const escapeHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character])
const formatMoney = value => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(value || 0))
const todayLocal = () => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}
const wikimediaFilePage = imageUrl => {
    const prefix = 'https://upload.wikimedia.org/wikipedia/commons/'
    if (!String(imageUrl).startsWith(prefix)) return ''
    const fileName = String(imageUrl).split('/').pop().split(/[?#]/)[0]
    return fileName ? `https://commons.wikimedia.org/wiki/File:${fileName}` : ''
}

function showToast(message) {
    const toast = byId('toast')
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

function modelAvailability(model) {
    return Number(model.available_units || 0)
}

function renderCatalog() {
    byId('modelCount').textContent = `${models.length} ${models.length === 1 ? 'modelo' : 'modelos'}`
    byId('catalog').innerHTML = models.map(model => {
        const photos = Array.isArray(model.image_urls) ? model.image_urls : []
        const image = photos.length
            ? `<div class="photo-gallery"><img class="inflatable-photo" src="${escapeHtml(photos[0])}" alt="Fotografía de ${escapeHtml(model.name)}" loading="lazy">
              ${wikimediaFilePage(photos[0]) ? `<a class="photo-credit" href="${escapeHtml(wikimediaFilePage(photos[0]))}" target="_blank" rel="noopener noreferrer">Fuente y licencia de la fotografía</a>` : ''}
              ${photos.length > 1 ? `<div class="photo-thumbs">${photos.slice(1).map((photo, index) => `<img src="${escapeHtml(photo)}" alt="Fotografía ${index + 2} de ${escapeHtml(model.name)}" loading="lazy">`).join('')}</div>` : ''}</div>`
            : '<div class="photo-empty">Sin fotografías registradas</div>'
        const availability = modelAvailability(model)
        const statusClass = availability > 0 ? 'text-bg-success' : 'text-bg-secondary'
        return `<article class="inflatable-card ${Number(model.id) === selectedModelId ? 'selected' : ''}">
            ${image}
            <div class="inflatable-body">
              <div class="d-flex justify-content-between align-items-start gap-2">
                <h3 class="h5">${escapeHtml(model.name)}</h3>
                <span class="badge availability-badge ${statusClass}">${availability} disponible(s)</span>
              </div>
              <p class="text-secondary small">${escapeHtml(model.description)}</p>
              <dl class="spec-list">
                <dt>Dimensiones</dt><dd>${Number(model.width_m).toFixed(2)} × ${Number(model.length_m).toFixed(2)} × ${Number(model.height_m).toFixed(2)} m (ancho × largo × alto)</dd>
                <dt>Espacio mínimo</dt><dd>${Number(model.required_space_width_m).toFixed(2)} × ${Number(model.required_space_length_m).toFixed(2)} m (ancho × largo)</dd>
                <dt>Electricidad</dt><dd>${Number(model.motor_count)} motor(es), ${Number(model.connections_per_motor)} conexión(es) por motor</dd>
                <dt>Terreno</dt><dd>${escapeHtml(model.terrain_requirements)}</dd>
                ${model.additional_requirements ? `<dt>Otros requisitos</dt><dd>${escapeHtml(model.additional_requirements)}</dd>` : ''}
              </dl>
              <div class="d-flex justify-content-between align-items-center border-top pt-3 mt-2">
                <strong>${formatMoney(model.daily_price)} <small class="text-secondary fw-normal">/ día</small></strong>
                ${isAdmin ? '' : `<button class="btn btn-sm btn-outline-primary" type="button" data-select-model="${Number(model.id)}">Consultar / cotizar</button>`}
              </div>
            </div>
        </article>`
    }).join('') || '<div class="alert alert-info">No hay modelos activos registrados en el inventario.</div>'
}

function updateQuoteTotal() {
    if (isAdmin) return
    const model = models.find(item => Number(item.id) === selectedModelId)
    if (!model) return
    const quantity = Number(byId('quantity').value || 0)
    const available = modelAvailability(model)
    const total = Math.round(Number(model.daily_price) * quantity * 100) / 100
    const date = byId('rentalDate').value
    const deadlineDays = date
        ? Math.round((Date.parse(`${date}T00:00:00Z`) - 7 * 86400000 - Date.parse(`${todayLocal()}T00:00:00Z`)) / 86400000)
        : null
    const advanceRequired = deadlineDays !== null && deadlineDays <= 0
        ? total
        : Math.round(total * 50) / 100
    byId('quoteTotal').textContent = quantity > 0 ? `${formatMoney(total)} total por el día` : ''
    byId('advanceRequired').textContent = formatMoney(advanceRequired)
    byId('guaranteeAmount').textContent = guaranteePercent === null
        ? 'Consultando política…'
        : formatMoney(Math.max(0.01, Math.round(total * guaranteePercent) / 100))
    byId('initialPaymentAmount').min = String(advanceRequired)
    byId('initialPaymentAmount').max = String(total)
    if (!paymentAmountTouched || !byId('initialPaymentAmount').value) {
        byId('initialPaymentAmount').value = quantity > 0 ? advanceRequired.toFixed(2) : ''
    }
    byId('paymentRule').textContent = deadlineDays !== null && deadlineDays <= 0
        ? 'La fecha límite de liquidación venció o llega en siete días o menos; se requiere liquidar el total para apartar.'
        : 'El anticipo mínimo es 50% del total; la liquidación vence siete días antes del evento.'
    const paymentAmount = Number(byId('initialPaymentAmount').value)
    byId('balanceAfterPayment').textContent = formatMoney(Math.max(0, total - (Number.isFinite(paymentAmount) ? paymentAmount : 0)))
    byId('quantity').max = String(Math.max(1, available))
    byId('reserveButton').disabled = guaranteePercent === null || cancellationLeadHours === null || available < 1 || quantity < 1 ||
        quantity > available || !Number.isFinite(paymentAmount) || paymentAmount < advanceRequired || paymentAmount > total
    byId('availabilityNote').textContent = quantity > available
        ? `La cantidad solicitada supera las ${available} unidades disponibles para esa fecha.`
        : ''
}

function selectModel(id) {
    if (isAdmin) return
    selectedModelId = id
    const model = models.find(item => Number(item.id) === id)
    if (!model) return
    byId('noSelection').hidden = true
    byId('selectedModelPanel').hidden = false
    byId('selectedModelName').textContent = model.name
    byId('selectedRequirements').innerHTML = `
      <p><strong>Espacio mínimo:</strong> ${Number(model.required_space_width_m).toFixed(2)} × ${Number(model.required_space_length_m).toFixed(2)} m (ancho × largo).</p>
      <p><strong>Terreno:</strong> ${escapeHtml(model.terrain_requirements)}</p>
      <p><strong>Electricidad:</strong> ${Number(model.connections_per_motor)} conexión(es) por cada uno de sus ${Number(model.motor_count)} motor(es).</p>
      ${model.additional_requirements ? `<p><strong>Otros requisitos técnicos:</strong> ${escapeHtml(model.additional_requirements)}</p>` : ''}
    `
    byId('quantity').value = '1'
    paymentAmountTouched = false
    renderCatalog()
    updateQuoteTotal()
    if (window.innerWidth < 1200) byId('selectedModelPanel').scrollIntoView({ behavior: 'smooth', block: 'center' })
}

async function loadCatalog() {
    const date = byId('rentalDate').value
    if (!date) throw new Error('Selecciona una fecha para consultar el catálogo.')
    byId('availabilityNote').textContent = 'Consultando inventario…'
    const data = await requestJson(`${base}/api/brincolines/catalogo?date=${encodeURIComponent(date)}`)
    models = data.models
    dateToken = date
    if (!isAdmin && selectedModelId && !models.some(model => Number(model.id) === selectedModelId)) {
        selectedModelId = null
        byId('noSelection').hidden = false
        byId('selectedModelPanel').hidden = true
    }
    renderCatalog()
    updateQuoteTotal()
    if (!models.length) byId('availabilityNote').textContent = 'No hay modelos activos registrados.'
    else byId('availabilityNote').textContent = `Disponibilidad para el día completo ${date}.`
}

async function loadRentalConfiguration() {
    const data = await requestJson(`${base}/api/brincolines/configuracion`)
    guaranteePercent = Number(data.guaranteePercent)
    if (!Number.isFinite(guaranteePercent) || guaranteePercent <= 0 || guaranteePercent > 100) {
        throw new Error('El porcentaje de garantía no está configurado correctamente.')
    }
    cancellationLeadHours = Number(data.cancellationLeadHours)
    if (!Number.isFinite(cancellationLeadHours) || cancellationLeadHours < 0) {
        throw new Error('El plazo de cancelación de brincolines no está configurado correctamente.')
    }
    updateQuoteTotal()
}

const reservationStatus = status => ({
    reserved: 'Apartado', confirmed: 'Rentado', completed: 'Recogido; en inspección', cancelled: 'Cancelado'
})[status] || status
const paymentBadgeClass = status => ({
    liquidated: 'text-bg-success',
    liquidation_pending: 'text-bg-warning',
    advance_paid: 'text-bg-info',
    pending_advance: 'text-bg-secondary'
})[status] || 'text-bg-secondary'
const paymentStatus = status => ({
    pending_advance: 'Pendiente de anticipo',
    advance_paid: 'Anticipo pagado',
    liquidation_pending: 'Liquidación pendiente',
    liquidated: 'Liquidado'
})[status] || status
const guaranteeStatus = status => ({
    pending: 'Pendiente de pago',
    paid: 'Pagada',
    partially_retained: 'Retenida parcialmente',
    fully_retained: 'Retenida totalmente',
    refunded: 'Devuelta'
})[status] || status

function renderReservations() {
    byId('reservations').innerHTML = reservations.map(reservation => {
        const date = reservation.rental_date_iso
        const actions = []
        if (!isAdmin && reservation.status === 'reserved') {
            actions.push(`<button class="btn btn-sm btn-outline-danger" data-reservation-action="cancelar" data-id="${Number(reservation.id)}">Cancelar</button>`)
        }
        if (isAdmin && reservation.status === 'reserved' && date <= todayLocal()) {
            actions.push(`<button class="btn btn-sm btn-outline-primary" data-reservation-action="entrega" data-id="${Number(reservation.id)}">Registrar entrega</button>`)
        }
        return `<article class="reservation-item">
          <div class="d-flex justify-content-between gap-2">
            <h3>${escapeHtml(reservation.model_name)}</h3>
            <div class="d-flex flex-wrap gap-1 justify-content-end">
              <span class="badge text-bg-light">${escapeHtml(reservationStatus(reservation.status))}</span>
              ${reservation.payment_status ? `<span class="badge ${paymentBadgeClass(reservation.payment_status)}">${escapeHtml(paymentStatus(reservation.payment_status))}</span>` : ''}
            </div>
          </div>
          <div class="small text-secondary">${escapeHtml(reservation.reservation_code)} · ${escapeHtml(date)} · ${Number(reservation.quantity)} unidad(es)</div>
          <div class="small">${escapeHtml(reservation.customer_name)} · ${escapeHtml(reservation.customer_phone)}</div>
          <div class="small fw-semibold">${formatMoney(reservation.total_price)}</div>
          ${reservation.finance_is_combined
            ? `<p class="small text-secondary mb-0 mt-1">Pago combinado: ${escapeHtml(paymentStatus(reservation.payment_status))}. Los pagos y la garantía se administran en la reserva vinculada del salón.</p>`
            : `<div class="small mt-1">Pagos: ${escapeHtml(paymentStatus(reservation.payment_status))} · Pagado ${formatMoney(reservation.amount_paid)} · Saldo ${formatMoney(reservation.balance)}</div>
               <div class="small">Garantía: ${escapeHtml(guaranteeStatus(reservation.guarantee.status))} · ${formatMoney(reservation.guarantee.paid_amount)} de ${formatMoney(reservation.guarantee.expected_amount)}</div>
               ${reservation.payment_alert && reservation.balance > 0 ? `<div class="small text-warning-emphasis">Liquidación: ${escapeHtml(reservation.liquidation_deadline)}</div>` : ''}`}
          ${isAdmin && reservation.cancellation_reason ? `<p class="small text-secondary mb-0 mt-1">Cancelación: ${escapeHtml(reservation.cancellation_reason)}${reservation.cancellation_override ? ' (excepción)' : ''}</p>` : ''}
          ${actions.length ? `<div class="reservation-actions">${actions.join('')}</div>` : ''}
        </article>`
    }).join('') || '<p class="text-secondary small mb-0">No hay apartados recientes.</p>'
}

async function loadReservations() {
    const data = await requestJson(`${base}/api/brincolines/reservas`, { cache: 'no-store' })
    reservations = data.reservations
    renderReservations()
}

function statusLabel(status) {
    return ({ available: 'Disponible', rented: 'Rentado', inspection: 'Lavado / inspección' })[status] || status
}

function renderInventory(data) {
    byId('cancellationHours').value = data.cancellationLeadHours
    const unitsByModel = new Map()
    data.units.forEach(unit => {
        const list = unitsByModel.get(Number(unit.model_id)) || []
        list.push(unit)
        unitsByModel.set(Number(unit.model_id), list)
    })
    byId('inventoryModels').innerHTML = data.models.map(model => {
        const units = unitsByModel.get(Number(model.id)) || []
        const unitsHtml = units.map(unit => `<span class="badge text-bg-${unit.status === 'available' ? 'success' : unit.status === 'rented' ? 'primary' : 'warning'} unit-badge" title="${escapeHtml(unit.reason || '')}">
          ${escapeHtml(unit.asset_code)}: ${escapeHtml(statusLabel(unit.status))}
        </span>`).join('')
        return `<article class="inventory-model">
          <div class="d-flex flex-wrap justify-content-between gap-2">
            <div><h4>${escapeHtml(model.name)}</h4><div class="small text-secondary">${units.length} equipo(s) · ${model.active ? 'Activo' : 'Inactivo'}</div></div>
            <div class="d-flex flex-wrap gap-2">
              <button class="btn btn-sm btn-outline-primary" type="button" data-edit-model="${Number(model.id)}">Editar ficha</button>
              <button class="btn btn-sm btn-outline-secondary" type="button" data-toggle-model="${Number(model.id)}" data-active="${model.active ? 'true' : 'false'}">${model.active ? 'Desactivar' : 'Activar'}</button>
            </div>
          </div>
          <form class="add-units-form mt-3" data-model-units="${Number(model.id)}">
            <div class="row g-2 align-items-end">
              <div class="col-sm-4">
                <label class="form-label small mb-1" for="unitQuantity-${Number(model.id)}">Cantidad de equipos</label>
                <select id="unitQuantity-${Number(model.id)}" class="form-select form-select-sm" data-unit-quantity aria-label="Cantidad de equipos a agregar">
                  ${Array.from({ length: 100 }, (_, index) => `<option value="${index + 1}"${index === 1 ? ' selected' : ''}>${index + 1}</option>`).join('')}
                </select>
              </div>
              <div class="col-sm-8 text-sm-end"><button class="btn btn-sm btn-outline-success" type="submit">Agregar equipos</button></div>
              <div class="col-12"><small class="text-secondary">Se asignará un identificador automáticamente a cada equipo.</small></div>
            </div>
          </form>
          <div class="inventory-units">${unitsHtml || '<span class="text-secondary small">Sin unidades registradas.</span>'}</div>
        </article>`
    }).join('') || '<p class="text-secondary">Aún no hay modelos registrados.</p>'

    const inspections = data.units.filter(unit => unit.status === 'inspection')
    byId('inspectionUnits').innerHTML = inspections.map(unit => {
      const model = data.models.find(item => Number(item.id) === Number(unit.model_id))
      const modelName = model && model.name ? model.name : ''
      return `<article class="inspection-item">
      <div class="fw-semibold">${escapeHtml(unit.asset_code)}</div>
      <div class="small text-secondary">${escapeHtml(modelName)}</div>
      <div class="small text-secondary">${unit.changed_at ? `Último cambio: ${escapeHtml(String(unit.changed_at))} · ${escapeHtml(unit.changed_by_name || '')}` : ''}</div>
      ${unit.maintenance_status === 'completed'
       ? '<div class="small text-success mt-2">Limpieza finalizada; pendiente de aprobación de inspección.</div><button class="btn btn-sm btn-success mt-2" type="button" data-approve-inspection="' + Number(unit.id) + '">Aprobar inspección</button>'
       : '<div class="small text-warning mt-2">Pendiente de limpieza.</div>'}
    </article>`
    }).join('') || '<p class="text-secondary small mb-0">No hay equipos pendientes de inspección.</p>'
}

async function loadAdminInventory() {
    if (!isAdmin) return
    const data = await requestJson(`${base}/api/admin/brincolines/inventario`)
    renderInventory(data)
}

function resetModelForm() {
    byId('modelForm').reset()
    byId('modelId').value = ''
    byId('modelFormHeading').textContent = 'Registrar modelo'
}

function fillModelForm(id) {
    const model = models.find(item => Number(item.id) === id)
    if (!model) return
    byId('modelId').value = model.id
    byId('modelName').value = model.name
    byId('modelDescription').value = model.description
    byId('widthM').value = model.width_m
    byId('lengthM').value = model.length_m
    byId('heightM').value = model.height_m
    byId('requiredSpaceWidthM').value = model.required_space_width_m
    byId('requiredSpaceLengthM').value = model.required_space_length_m
    byId('motorCount').value = model.motor_count
    byId('connectionsPerMotor').value = model.connections_per_motor
    byId('terrainRequirements').value = model.terrain_requirements
    byId('additionalRequirements').value = model.additional_requirements || ''
    byId('imageUrls').value = Array.isArray(model.image_urls) ? model.image_urls.join('\n') : ''
    byId('dailyPrice').value = model.daily_price
    byId('modelFormHeading').textContent = `Editar: ${model.name}`
    byId('modelForm').scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function showRentalTerms(model, quantity, customerName, customerPhone, date) {
    const cancellationUnit = cancellationLeadHours === 1 ? 'hora' : 'horas'
    byId('rentalTermsContent').innerHTML = `
      <p><strong>Cliente responsable:</strong> ${escapeHtml(customerName)} (${escapeHtml(customerPhone)})<br>
      <strong>Servicio:</strong> ${Number(quantity)} unidad(es) de ${escapeHtml(model.name)}<br>
      <strong>Fecha:</strong> ${escapeHtml(date)} (renta por día completo)</p>
      <h3>Entrega, uso y devolución del equipo</h3>
      <p>La persona responsable registrada debe estar presente para recibir el brincolín, revisar su estado y atender las indicaciones de instalación. También deberá estar disponible al finalizar para la revisión y devolución del equipo.</p>
      <p>El cliente se compromete a respetar los requisitos de espacio, terreno, electricidad y demás especificaciones del modelo, así como su capacidad y las instrucciones de seguridad. No deberá mover, modificar ni usar el equipo en condiciones inseguras. Los niños deberán contar con supervisión adulta durante el uso.</p>
      <h3>Pagos, cancelaciones y devoluciones</h3>
      <p>El pago inicial se abona al precio de renta; el saldo debe liquidarse conforme al plazo informado al reservar (siete días antes del evento). Si la fecha está dentro de ese plazo, se requiere cubrir el total para apartar.</p>
      <p>El depósito de garantía indicado en la cotización (${escapeHtml(byId('guaranteeAmount').textContent)}) es independiente del precio de renta y se devuelve después de la inspección, descontando únicamente incidencias documentadas por daños o faltantes. La cancelación debe solicitarse con al menos ${cancellationLeadHours} ${cancellationUnit} de anticipación; fuera de ese plazo se requiere autorización de administración. La cancelación no genera una devolución automática: cualquier reembolso se revisará conforme a los pagos realizados y la política aplicable.</p>
      <h3>Daños, pérdidas y cargos</h3>
      <p>El cliente responsable responderá por daños, pérdida del equipo o faltantes ocurridos durante la renta, salvo el desgaste normal. El cargo se determinará según la evaluación y el costo razonable de reparación o reposición, se documentará como incidencia y podrá descontarse de la garantía. Si el daño excede la garantía, el cliente cubrirá la diferencia. No se establece una multa fija sin evaluar el daño.</p>
      <p>Al confirmar, la persona responsable declara haber leído y aceptado estas condiciones.</p>`
    byId('rentalTermsDialog').showModal()
}

byId('catalog').addEventListener('click', event => {
    const button = event.target.closest('[data-select-model]')
    if (button) selectModel(Number(button.dataset.selectModel))
})
byId('refreshCatalog').addEventListener('click', () => loadCatalog().catch(error => showToast(error.message)))
byId('rentalDate').addEventListener('change', () => {
    if (selectedModelId) loadCatalog().catch(error => showToast(error.message))
})
if (!isAdmin) {
    byId('quantity').addEventListener('input', updateQuoteTotal)
    byId('initialPaymentAmount').addEventListener('input', () => {
        paymentAmountTouched = true
        updateQuoteTotal()
    })
    byId('paymentMethod').addEventListener('change', updateQuoteTotal)

    byId('reserveButton').addEventListener('click', () => {
        const model = models.find(item => Number(item.id) === selectedModelId)
        if (!model) return showToast('Selecciona un modelo.')
        if (dateToken !== byId('rentalDate').value) return showToast('Vuelve a consultar la disponibilidad para la fecha seleccionada.')
        const customerName = byId('customerName').value.trim()
        const customerPhone = byId('customerPhone').value.trim()
        if (!customerName || !customerPhone) return showToast('Captura el nombre y teléfono del cliente.')
        const quantity = Number(byId('quantity').value)
        showRentalTerms(model, quantity, customerName, customerPhone, byId('rentalDate').value)
    })

    byId('cancelTermsButton').addEventListener('click', () => byId('rentalTermsDialog').close())
    byId('acceptTermsButton').addEventListener('click', async () => {
        const model = models.find(item => Number(item.id) === selectedModelId)
        if (!model) return showToast('Selecciona un modelo.')
        const button = byId('acceptTermsButton')
        button.disabled = true
        const customerName = byId('customerName').value.trim()
        const customerPhone = byId('customerPhone').value.trim()
        const quantity = Number(byId('quantity').value)
        const initialPaymentAmount = Number(byId('initialPaymentAmount').value)
        const paymentMethod = byId('paymentMethod').value
        try {
            const result = await requestJson(`${base}/api/brincolines/reservas`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    modelId: model.id,
                    date: byId('rentalDate').value,
                    quantity,
                    customerName,
                    customerPhone,
                    initialPaymentAmount,
                    paymentMethod,
                    termsAcceptance: termsAcceptanceText
                })
            })
            byId('rentalTermsDialog').close()
            showToast(`Apartado ${result.reservationCode} registrado. Pago inicial: ${formatMoney(result.amountPaid)}; saldo: ${formatMoney(result.balance)}; garantía: ${formatMoney(result.guaranteeAmount)}.`)
            await Promise.all([loadCatalog(), loadReservations(), loadAdminInventory()])
        } catch (error) {
            showToast(error.message)
            loadCatalog().catch(loadError => showToast(loadError.message))
        } finally {
            button.disabled = false
        }
    })
}

byId('reservations').addEventListener('click', async event => {
    const button = event.target.closest('[data-reservation-action]')
    if (!button) return
    const action = button.dataset.reservationAction
    const id = Number(button.dataset.id)
    const endpoint = action === 'entrega'
        ? `${base}/api/brincolines/reservas/${id}/entrega`
        : `${base}/api/brincolines/reservas/${id}/${action}`
    try {
        const result = await requestJson(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason: '' })
        })
        showToast(result.message)
        await Promise.all([loadReservations(), loadCatalog(), loadAdminInventory()])
    } catch (error) {
        showToast(error.message)
    }
})

if (isAdmin) {
    byId('modelForm').addEventListener('submit', async event => {
        event.preventDefault()
        const id = byId('modelId').value
        const body = {
            name: byId('modelName').value.trim(),
            description: byId('modelDescription').value.trim(),
            widthM: byId('widthM').value,
            lengthM: byId('lengthM').value,
            heightM: byId('heightM').value,
            requiredSpaceWidthM: byId('requiredSpaceWidthM').value,
            requiredSpaceLengthM: byId('requiredSpaceLengthM').value,
            motorCount: byId('motorCount').value,
            connectionsPerMotor: byId('connectionsPerMotor').value,
            terrainRequirements: byId('terrainRequirements').value.trim(),
            additionalRequirements: byId('additionalRequirements').value.trim(),
            imageUrls: byId('imageUrls').value,
            dailyPrice: byId('dailyPrice').value
        }
        try {
            const result = await requestJson(`${base}/api/admin/brincolines/modelos${id ? `/${id}` : ''}`, {
                method: id ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            })
            showToast(result.message)
            resetModelForm()
            await Promise.all([loadAdminInventory(), loadCatalog()])
        } catch (error) {
            showToast(error.message)
        }
    })

    byId('resetModelForm').addEventListener('click', resetModelForm)
    byId('inventoryModels').addEventListener('click', async event => {
        const edit = event.target.closest('[data-edit-model]')
        if (edit) return fillModelForm(Number(edit.dataset.editModel))
        const toggle = event.target.closest('[data-toggle-model]')
        if (!toggle) return
        try {
            const result = await requestJson(`${base}/api/admin/brincolines/modelos/${Number(toggle.dataset.toggleModel)}/activo`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ active: toggle.dataset.active !== 'true' })
            })
            showToast(result.message)
            await Promise.all([loadAdminInventory(), loadCatalog()])
        } catch (error) {
            showToast(error.message)
        }
    })
    byId('inventoryModels').addEventListener('submit', async event => {
        const form = event.target.closest('[data-model-units]')
        if (!form) return
        event.preventDefault()
        if (!form.reportValidity()) return
        const quantity = Number(form.querySelector('[data-unit-quantity]').value)
        try {
            const result = await requestJson(`${base}/api/admin/brincolines/modelos/${Number(form.dataset.modelUnits)}/equipos`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ quantity })
            })
            showToast(result.message)
            form.reset()
            await Promise.all([loadAdminInventory(), loadCatalog()])
        } catch (error) {
            showToast(error.message)
        }
    })
    byId('inspectionUnits').addEventListener('click', async event => {
        const button = event.target.closest('[data-approve-inspection]')
        if (!button) return
        const reason = window.prompt('Motivo / resultado de inspección (opcional):') || ''
        try {
            const result = await requestJson(`${base}/api/admin/brincolines/equipos/${Number(button.dataset.approveInspection)}/inspeccion`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason })
            })
            showToast(result.message)
            await Promise.all([loadAdminInventory(), loadCatalog()])
        } catch (error) {
            showToast(error.message)
        }
    })
    byId('cancellationForm').addEventListener('submit', async event => {
        event.preventDefault()
        try {
            const result = await requestJson(`${base}/api/admin/brincolines/politica-cancelacion`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hours: Number(byId('cancellationHours').value) })
            })
            byId('cancellationHours').value = result.cancellationLeadHours
            showToast('Política de cancelación actualizada.')
        } catch (error) {
            showToast(error.message)
        }
    })
}

byId('rentalDate').min = todayLocal()
byId('rentalDate').value = todayLocal()
const initialLoads = [loadCatalog(), loadReservations()]
if (isAdmin) initialLoads.push(loadAdminInventory())
else initialLoads.push(loadRentalConfiguration())
Promise.all(initialLoads)
    .catch(error => showToast(error.message))
byId('refresh-reservations').addEventListener('click', () => {
    loadReservations().catch(error => showToast(error.message))
})
window.addEventListener('focus', () => {
    loadReservations().catch(error => showToast(error.message))
})
