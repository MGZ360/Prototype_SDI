// Estado global usado por la interfaz de disponibilidad y renta de salones.
const rentalProfileBase = document.body.dataset.profileBase || ''
let rooms = []
let foods = []
let inflatables = []
let capacity = 'all'
let selectedRoom = null
let guaranteePercent = null
let initialPaymentTouched = false
const termsAcceptanceText = 'Si estoy de acuerdo con los términos y condiciones'

// Construye el formato de moneda mostrado al usuario.
const formatMoney = value => new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN'
}).format(value)
const escapeHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character])

// Conserva referencias a los contenedores principales de la pagina.
const els = {
    rooms: document.querySelector('#rooms'),
    empty: document.querySelector('#emptySummary'),
    summary: document.querySelector('#summaryBody'),
    filterDate: document.querySelector('#filterDate')
}

// Dibuja las tarjetas de salones y habilita la seleccion disponible.
function renderRooms() {
    els.rooms.innerHTML = rooms.map(room => `
        <article class="room">
            <div class="room-image" style="background-image:url('${escapeHtml(room.image_url || '')}')">
                <span class="status ${room.status === 'Ocupado' ? 'occupied' : ''}">${escapeHtml(room.status)}</span>
            </div>
            <div class="room-body">
                <div class="room-name-row">
                    <div>
                        <h3>${escapeHtml(room.name)}</h3>
                        <div class="capacity-text"><i class="fa-solid fa-users"></i> Hasta ${room.capacity} personas</div>
                    </div>
                </div>
                <div class="amenities">${room.amenities.map(item => `<span class="amenity">${escapeHtml(item)}</span>`).join('')}</div>
                <div class="room-footer">
                    <div class="room-price"><strong>${formatMoney(room.base_price)}</strong><br><span>por evento</span></div>
                    <button class="select-room" data-id="${room.id}" ${room.status === 'Ocupado' ? 'disabled' : ''}>Seleccionar Salón</button>
                </div>
            </div>
        </article>
    `).join('') || '<p>No hay salones disponibles con este aforo.</p>'

    document.querySelectorAll('.select-room:not([disabled])').forEach(button => {
        button.addEventListener('click', () => selectRoom(Number(button.dataset.id)))
    })
}

// Marca un salon como seleccionado y muestra sus datos en el resumen.
function selectRoom(id) {
    selectedRoom = rooms.find(room => room.id === id)
    els.empty.style.display = 'none'
    els.summary.style.display = 'block'
    document.querySelector('#selectedImage').src = selectedRoom.image_url
    document.querySelector('#selectedName').textContent = selectedRoom.name
    document.querySelector('#selectedCapacity').textContent = `Hasta ${selectedRoom.capacity} personas`
    document.querySelectorAll('.select-room').forEach(button => {
        button.classList.toggle('selected', Number(button.dataset.id) === id)
    })
    updateTotals()
    document.querySelector('.summary-column').scrollIntoView({ behavior: 'smooth', block: 'start' })
}

// Recalcula el costo base, alimentos, total, anticipo y saldo del evento.
function updateTotals() {
    if (!selectedRoom) return
    const complete = document.querySelector('input[name="package"]:checked').value === 'complete'
    const foodPrice = complete
        ? [...document.querySelectorAll('.food.active')].reduce((sum, food) => sum + Number(food.dataset.price), 0)
        : 0
    const base = Number(selectedRoom.base_price)
    const selectedInflatable = inflatables.find(item => Number(item.id) === Number(document.querySelector('#inflatableModel').value))
    const inflatableQuantity = Number(document.querySelector('#inflatableQuantity').value || 0)
    const inflatable = selectedInflatable ? Number(selectedInflatable.daily_price) * inflatableQuantity : 0
    const total = base + inflatable + foodPrice
    const advance = Math.round(total * 50) / 100
    const eventDate = new Date(`${els.filterDate.value}T00:00:00Z`)
    const now = new Date()
    const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const todayDate = new Date(`${localToday}T00:00:00Z`)
    const daysUntilDeadline = Number.isNaN(eventDate.getTime())
        ? null
        : Math.round((eventDate.getTime() - todayDate.getTime()) / 86400000) - 7
    const requiredInitialPayment = daysUntilDeadline !== null && daysUntilDeadline <= 0 ? total : advance
    const initialPaymentInput = document.querySelector('#initialPaymentAmount')
    if (!initialPaymentTouched) initialPaymentInput.value = requiredInitialPayment.toFixed(2)
    initialPaymentInput.min = requiredInitialPayment.toFixed(2)
    initialPaymentInput.max = total.toFixed(2)
    const initialPayment = Number(initialPaymentInput.value)
    const paymentIsValid = Number.isFinite(initialPayment) &&
        initialPayment >= requiredInitialPayment && initialPayment <= total
    const dueDate = daysUntilDeadline === null
        ? ''
        : new Date(eventDate.getTime() - 7 * 86400000).toISOString().slice(0, 10)

    document.querySelector('#baseCost').textContent = formatMoney(base)
    document.querySelector('#bouncyCost').textContent = selectedInflatable ? formatMoney(inflatable) : 'No seleccionado'
    document.querySelector('#foodCost').textContent = formatMoney(foodPrice)
    document.querySelector('#totalCost').textContent = formatMoney(total)
    document.querySelector('#remainingCost').textContent = formatMoney(Math.max(0, total - (Number.isFinite(initialPayment) ? initialPayment : 0)))
    document.querySelector('#advanceCost').textContent = formatMoney(advance)
    document.querySelector('#guaranteeAmount').textContent = guaranteePercent === null
        ? 'Configurando…'
        : formatMoney(total * guaranteePercent / 100)

    const alert = document.querySelector('#liquidationAlert')
    alert.className = 'small mt-2'
    if (daysUntilDeadline !== null && daysUntilDeadline < 0) {
        alert.textContent = ''
    } else if (daysUntilDeadline !== null && daysUntilDeadline <= 10) {
        alert.classList.add(daysUntilDeadline <= 0 ? 'text-danger' : 'text-warning')
        alert.textContent = daysUntilDeadline === 0
            ? `La liquidación vence hoy (${dueDate}); se requiere el pago total para reservar.`
            : `La liquidación vence en ${daysUntilDeadline} días (${dueDate}).`
    } else {
        alert.textContent = dueDate ? `Liquida el saldo a más tardar el ${dueDate}.` : ''
    }

    document.querySelector('#confirmBtn').disabled = guaranteePercent === null ||
        !paymentIsValid ||
        Boolean(selectedInflatable && inflatableQuantity > Number(selectedInflatable.available_units))
}

async function loadRentalConfiguration() {
    const response = await fetch(`${rentalProfileBase}/api/salones/configuracion`)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error)
    guaranteePercent = Number(data.guaranteePercent)
    if (!Number.isFinite(guaranteePercent) || guaranteePercent <= 0 || guaranteePercent > 100) {
        throw new Error('El porcentaje de garantía configurado no es válido.')
    }
    updateTotals()
}

// Cambia el filtro de aforo y vuelve a consultar los salones.
document.querySelectorAll('.capacity button').forEach(button => {
    button.addEventListener('click', () => {
        document.querySelectorAll('.capacity button').forEach(item => item.classList.remove('active'))
        button.classList.add('active')
        capacity = button.dataset.capacity
        loadAvailability().catch(error => showToast(error.message))
    })
})

const eventAudienceSelect = document.querySelector('#eventAudience')
const childSupervisorField = document.querySelector('#childSupervisorField')
const childSupervisorInput = document.querySelector('#childSupervisorName')
eventAudienceSelect.addEventListener('change', () => {
    const isChildrenEvent = eventAudienceSelect.value === 'children'
    childSupervisorField.hidden = !isChildrenEvent
    childSupervisorInput.required = isChildrenEvent
    if (!isChildrenEvent) childSupervisorInput.value = ''
})

// Solicita al servidor los salones disponibles con los filtros actuales.
async function loadAvailability() {
    const params = new URLSearchParams({
        date: els.filterDate.value,
        capacity
    })
    const response = await fetch(`${rentalProfileBase}/api/salones/disponibilidad?${params}`)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error)
    rooms = data.rooms
    renderRooms()
    document.querySelector('.rooms-head span').textContent = `${rooms.length} opciones encontradas`
    await loadInflatables()
}

// Carga los modelos reales y sus requisitos para la fecha del evento seleccionada.
async function loadInflatables() {
    const select = document.querySelector('#inflatableModel')
    if (!els.filterDate.value) return
    const previousId = select.value
    const response = await fetch(`${rentalProfileBase}/api/brincolines/catalogo?date=${encodeURIComponent(els.filterDate.value)}`)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error)
    inflatables = data.models
    select.innerHTML = '<option value="">Sin brincolín</option>' + inflatables.map(model => {
        const available = Number(model.available_units)
        return `<option value="${Number(model.id)}" ${available < 1 ? 'disabled' : ''}>${escapeHtml(model.name)} — ${available} disponible(s), ${formatMoney(model.daily_price)}/día</option>`
    }).join('')
    if (inflatables.some(model => String(model.id) === previousId && Number(model.available_units) > 0)) select.value = previousId
    updateInflatableRequirements()
    if (selectedRoom) updateTotals()
}

function updateInflatableRequirements() {
    const model = inflatables.find(item => Number(item.id) === Number(document.querySelector('#inflatableModel').value))
    const quantity = document.querySelector('#inflatableQuantity')
    const availability = document.querySelector('#inflatableAvailability')
    const requirements = document.querySelector('#inflatableRequirements')
    quantity.disabled = !model
    if (!model) {
        quantity.value = '1'
        availability.textContent = ''
        requirements.textContent = 'Selecciona un modelo para consultar su disponibilidad y requisitos de instalación.'
        return
    }
    const available = Number(model.available_units)
    quantity.max = String(available)
    if (Number(quantity.value) > available) quantity.value = String(available)
    availability.textContent = `${available} unidad(es) disponibles para el día completo`
    requirements.innerHTML = `<strong>Espacio mínimo:</strong> ${Number(model.required_space_width_m).toFixed(2)} × ${Number(model.required_space_length_m).toFixed(2)} m.
      <br><strong>Terreno:</strong> ${escapeHtml(model.terrain_requirements)}
      <br><strong>Electricidad:</strong> ${Number(model.connections_per_motor)} conexión(es) por cada uno de ${Number(model.motor_count)} motor(es).
      ${model.additional_requirements ? `<br><strong>Otros requisitos:</strong> ${escapeHtml(model.additional_requirements)}` : ''}`
}

// Ejecuta una consulta manual cuando se presiona el boton de busqueda.
document.querySelector('#consultBtn').addEventListener('click', () => {
    loadAvailability().catch(error => showToast(error.message))
})
els.filterDate.addEventListener('change', () => {
    if (selectedRoom) updateTotals()
    loadAvailability().catch(error => showToast(error.message))
})
document.querySelector('#inflatableModel').addEventListener('change', () => {
    updateInflatableRequirements()
    if (selectedRoom) updateTotals()
})
document.querySelector('#inflatableQuantity').addEventListener('input', () => {
    if (selectedRoom) updateTotals()
})
document.querySelector('#initialPaymentAmount').addEventListener('input', () => {
    initialPaymentTouched = true
    if (selectedRoom) updateTotals()
})

// Cambia modalidad, activa alimentos y recalcula el costo.
document.querySelectorAll('input[name="package"]').forEach(option => {
    option.addEventListener('change', () => {
        document.querySelectorAll('.package').forEach(packageItem => packageItem.classList.remove('active'))
        option.closest('.package').classList.add('active')
        document.querySelector('#foodList').classList.toggle('show', option.value === 'complete')
        updateTotals()
    })
})

// Descarga el catalogo de alimentos y crea los controles seleccionables.
async function loadFoods() {
    const response = await fetch(`${rentalProfileBase}/api/salones/alimentos`)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error)
    foods = data.foods
    document.querySelector('#foodList').innerHTML = foods.map(food => `
        <div class="food" data-id="${food.id}" data-price="${food.price}">
            <strong>${food.name}</strong>
            <span class="food-price">+${formatMoney(food.price)}</span>
            <small>${food.description || ''}</small>
        </div>
    `).join('')
    document.querySelectorAll('.food').forEach(food => {
        food.addEventListener('click', () => {
            food.classList.toggle('active')
            updateTotals()
        })
    })
}

// Muestra una alerta visual temporal sin bloquear la pantalla.
function showToast(message) {
    const toast = document.querySelector('#toast')
    toast.textContent = message
    toast.classList.add('show')
    setTimeout(() => toast.classList.remove('show'), 3500)
}

function showSalonRentalTerms() {
    const clientName = document.querySelector('#clientName').value.trim()
    const eventAudience = eventAudienceSelect.value
    const audienceNames = {
        children: 'Evento infantil (solo niños)',
        adults: 'Evento adultos (solo adultos)',
        mixed: 'Evento normal (mixto: niños y adultos)'
    }
    const selectedInflatable = inflatables.find(item => Number(item.id) === Number(document.querySelector('#inflatableModel').value))
    const inflatableQuantity = Number(document.querySelector('#inflatableQuantity').value || 0)
    const serviceDescription = selectedInflatable
        ? `Salón ${selectedRoom.name} y ${inflatableQuantity} brincolín(es) modelo ${selectedInflatable.name}`
        : `Salón ${selectedRoom.name}`
    const childSupervisor = eventAudience === 'children'
        ? `<p><strong>Responsable de supervisión infantil:</strong> ${escapeHtml(childSupervisorInput.value.trim())}</p>`
        : ''
    const inflatableTerms = selectedInflatable
        ? `<h3>Condiciones del brincolín</h3>
           <p>El uso debe respetar los requisitos del modelo, su capacidad, el espacio, el terreno y la instalación eléctrica indicada. No se permite mover, modificar ni usar el equipo en condiciones inseguras. Los niños deberán contar con supervisión adulta.</p>`
        : ''
    document.querySelector('#rentalTermsContent').innerHTML = `
      <p>      <strong>Cliente responsable:</strong> ${escapeHtml(clientName)} (${escapeHtml(document.querySelector('#clientPhone').value.trim())})<br>
      <strong>Servicio contratado:</strong> ${escapeHtml(serviceDescription)}<br>
      <strong>Fecha:</strong> ${escapeHtml(els.filterDate.value)} (día completo)<br>
      <strong>Tipo de evento:</strong> ${escapeHtml(audienceNames[eventAudience])}</p>
      ${childSupervisor}
      <h3>Entrega, cuidado y recepción</h3>
      <p>La persona responsable registrada deberá estar presente para recibir el salón, revisar su estado y el mobiliario incluido, y atender las indicaciones del personal. Deberá conservar y entregar el espacio y los bienes recibidos en condiciones adecuadas al finalizar el evento.</p>
      ${eventAudience === 'children'
        ? '<p>Por tratarse de un evento infantil, el responsable indicado deberá permanecer presente y vigilar a los niños durante todo el evento, hasta que termine y se realice la entrega del salón.</p>'
        : ''}
      <p>El uso del salón y de los servicios incluidos se limita a lo contratado. Cualquier cambio, daño o faltante deberá informarse al personal.</p>
      ${inflatableTerms}
      <h3>Pagos, cancelaciones y devoluciones</h3>
      <p>El pago inicial se abona al precio total de la renta y no se devuelve como un concepto separado al liquidar. El saldo deberá cubrirse conforme al plazo informado al reservar; si faltan siete días o menos para el evento, se requiere pagar el total para reservar. El depósito de garantía indicado en la cotización (${escapeHtml(document.querySelector('#guaranteeAmount').textContent)}) es independiente del precio y se devuelve después de la revisión del salón y los bienes, descontando únicamente incidencias documentadas.</p>
      <p>Para cancelar, la persona responsable debe comunicarse con el establecimiento. La cancelación no implica una devolución automática; cualquier reembolso se revisará conforme a los pagos realizados y a la política aplicable. La garantía, si fue pagada, se revisa por separado.</p>
      <h3>Daños, pérdidas y cargos</h3>
      <p>La persona responsable responderá por daños o faltantes en el salón, mobiliario, accesorios o, cuando aplique, el brincolín, salvo el desgaste normal. El cargo se determinará según la evaluación y el costo razonable de reparación o reposición, se registrará como incidencia y podrá descontarse de la garantía. Si el costo excede la garantía, deberá cubrirse la diferencia. No se establece una multa fija sin evaluar el daño.</p>
      <p>Al confirmar, la persona responsable declara haber leído y aceptado estas condiciones.</p>`
    document.querySelector('#rentalTermsDialog').showModal()
}

async function submitSalonReservation() {
    const modality = document.querySelector('input[name="package"]:checked').value
    const foodIds = modality === 'complete'
        ? [...document.querySelectorAll('.food.active')].map(food => Number(food.dataset.id))
        : []
    const response = await fetch(`${rentalProfileBase}/api/salones/reservas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            roomId: selectedRoom.id,
            date: els.filterDate.value,
            modality,
            clientName: document.querySelector('#clientName').value.trim(),
            clientPhone: document.querySelector('#clientPhone').value.trim(),
            eventAudience: eventAudienceSelect.value,
            childSupervisorName: childSupervisorInput.value.trim(),
            initialPaymentAmount: Number(document.querySelector('#initialPaymentAmount').value),
            paymentMethod: document.querySelector('#paymentMethod').value,
            foodIds,
            inflatableModelId: document.querySelector('#inflatableModel').value || null,
            inflatableQuantity: Number(document.querySelector('#inflatableQuantity').value || 0),
            termsAcceptance: termsAcceptanceText
        })
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error)
    document.querySelector('#rentalTermsDialog').close()
    showToast(data.inflatableReservationCode
        ? `Reserva ${data.reservationCode} y brincolín ${data.inflatableReservationCode} generados correctamente`
        : `Reserva ${data.reservationCode} generada correctamente`)
    initialPaymentTouched = false
    loadAvailability().catch(error => showToast(error.message))
}

// Valida cliente, salon, modalidad y presenta las condiciones antes de guardar.
document.querySelector('#confirmBtn').addEventListener('click', () => {
    if (!selectedRoom) return showToast('Selecciona un salón primero.')
    const clientName = document.querySelector('#clientName').value.trim()
    const clientPhone = document.querySelector('#clientPhone').value.trim()
    if (!clientName || !clientPhone) return showToast('Captura el nombre y teléfono del cliente.')
    const eventAudience = eventAudienceSelect.value
    const childSupervisorName = childSupervisorInput.value.trim()
    if (!['children', 'adults', 'mixed'].includes(eventAudience)) {
        return showToast('Selecciona el tipo de evento.')
    }
    if (eventAudience === 'children' && !childSupervisorName) {
        return showToast('Captura el nombre del responsable que vigilará a los niños.')
    }
    const initialPaymentAmount = Number(document.querySelector('#initialPaymentAmount').value)
    const paymentMethod = document.querySelector('#paymentMethod').value
    if (!Number.isFinite(initialPaymentAmount) || initialPaymentAmount <= 0 || !paymentMethod) {
        return showToast('Captura el importe y método de pago del anticipo.')
    }

    showSalonRentalTerms()
})

document.querySelector('#cancelTermsButton').addEventListener('click', () => document.querySelector('#rentalTermsDialog').close())
document.querySelector('#acceptTermsButton').addEventListener('click', async () => {
    const button = document.querySelector('#acceptTermsButton')
    button.disabled = true
    try {
        await submitSalonReservation()
    } catch (error) {
        showToast(error.message || 'No se pudo confirmar la reserva.')
    } finally {
        button.disabled = false
    }
})

// Establece la fecha actual y carga inicialmente todos los datos del modulo.
const today = new Date()
const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
els.filterDate.min = iso
els.filterDate.value = iso
loadFoods().catch(error => showToast(error.message))
loadRentalConfiguration().catch(error => showToast(error.message))
loadAvailability().catch(error => showToast(error.message))
