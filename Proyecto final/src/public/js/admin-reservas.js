const profileBase = document.body.dataset.profileBase || ''
const reservationList = document.getElementById('reservationList')
const methodNames = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', transferencia: 'Transferencia' }
const paymentStatusNames = {
    pending_advance: 'Pendiente de anticipo',
    advance_paid: 'Anticipo pagado',
    liquidation_pending: 'Liquidación pendiente',
    liquidated: 'Liquidado'
}
const guaranteeStatusNames = {
    pending: 'Pendiente de pago',
    paid: 'Pagada',
    partially_retained: 'Retenida parcialmente',
    fully_retained: 'Retenida totalmente',
    refunded: 'Devuelta'
}
let reservations = []

const formatMoney = value => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(value || 0))
const escapeHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character])

async function requestJson(path, options = {}) {
    const response = await fetch(`${profileBase}${path}`, options)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'No se pudo completar la operación.')
    return data
}

function showToast(message) {
    const toast = document.getElementById('toast')
    toast.textContent = message
    toast.classList.add('show')
    clearTimeout(showToast.timeout)
    showToast.timeout = setTimeout(() => toast.classList.remove('show'), 4000)
}

function methodOptions(selected = '') {
    return Object.entries(methodNames).map(([value, name]) =>
        `<option value="${value}" ${selected === value ? 'selected' : ''}>${name}</option>`
    ).join('')
}

function renderPayments(payments) {
    if (!payments.length) return '<p class="small text-secondary mb-0">No hay pagos anteriores registrados. Verifica los movimientos previos a esta función.</p>'
    return `<div class="table-responsive"><table class="table table-sm table-striped history-table mb-0">
      <thead><tr><th>Concepto</th><th>Importe</th><th>Método</th><th>Fecha</th><th>Registró</th></tr></thead>
      <tbody>${payments.map(payment => `<tr>
        <td>${payment.concept === 'anticipo' ? 'Anticipo' : 'Liquidación'}</td>
        <td>${formatMoney(payment.amount)}</td>
        <td>${escapeHtml(methodNames[payment.payment_method] || payment.payment_method)}</td>
        <td>${escapeHtml(payment.paid_at)}</td>
        <td>${escapeHtml(payment.registered_by)}</td>
      </tr>`).join('')}</tbody></table></div>`
}

function renderGuaranteeHistory(incidents, refunds) {
    const entries = [
        ...incidents.map(incident => ({
            date: incident.recorded_at,
            row: `<tr>
              <td>Retención · ${escapeHtml(incident.category.replace(/_/g, ' '))}</td>
              <td>${escapeHtml(incident.description)}</td>
              <td>${formatMoney(incident.retained_amount)}</td>
              <td>${escapeHtml(incident.recorded_at)} · ${escapeHtml(incident.recorded_by)}</td>
            </tr>`
        })),
        ...refunds.map(refund => ({
            date: refund.returned_at,
            row: `<tr>
              <td>Devolución</td><td>—</td><td>${formatMoney(refund.amount)}</td>
              <td>${escapeHtml(refund.returned_at)} · ${escapeHtml(refund.returned_by)} · ${escapeHtml(methodNames[refund.payment_method] || refund.payment_method)}</td>
            </tr>`
        }))
    ].sort((a, b) => String(a.date).localeCompare(String(b.date)))
    if (!entries.length) return '<p class="small text-secondary mb-0">Sin incidencias, retenciones ni devoluciones.</p>'
    return `<div class="table-responsive"><table class="table table-sm table-striped history-table mb-0">
      <thead><tr><th>Movimiento</th><th>Motivo</th><th>Importe</th><th>Fecha y responsable</th></tr></thead>
      <tbody>${entries.map(entry => entry.row).join('')}</tbody></table></div>`
}

function renderReservation(reservation) {
    const guarantee = reservation.guarantee
    const isCancelled = reservation.status === 'cancelled'
    const responsibilityNote = reservation.reservation_type === 'brincolin'
        ? 'La persona responsable debe estar presente durante la entrega y recepción del brincolín.'
        : 'La persona responsable debe estar presente durante la entrega y recepción de las instalaciones.'
    const isFullDay = reservation.start_time === '00:00' && String(reservation.end_time || '').startsWith('23:59')
    const timeLabel = isFullDay
        ? 'Día completo'
        : reservation.start_time && reservation.end_time
            ? `${escapeHtml(String(reservation.start_time).slice(0, 5))}–${escapeHtml(String(reservation.end_time).slice(0, 5))}`
            : 'Día completo'
    const dueAlert = !isCancelled && reservation.payment_alert && reservation.balance > 0
        ? `<div class="alert ${Number(reservation.days_to_deadline) <= 0 ? 'alert-danger' : 'alert-warning'} py-2 mt-3 mb-0">
             ${Number(reservation.days_to_deadline) < 0
                ? `Liquidación vencida desde ${escapeHtml(reservation.liquidation_deadline)}.`
                : Number(reservation.days_to_deadline) === 0
                    ? `La liquidación vence hoy (${escapeHtml(reservation.liquidation_deadline)}).`
                    : `La liquidación vence en ${Number(reservation.days_to_deadline)} día(s), el ${escapeHtml(reservation.liquidation_deadline)}.`}
           </div>`
        : ''
    const paymentForm = reservation.balance > 0 && !isCancelled
        ? `<form class="finance-form" data-action="payment">
             <h4 class="h6">Registrar pago de reserva</h4>
             <p class="small text-secondary">${Number(reservation.days_to_deadline) <= 0
                ? 'La fecha límite venció: este pago debe cubrir todo el saldo.'
                : 'El sistema clasifica el movimiento como anticipo o liquidación.'}</p>
             <div class="row g-2">
               <div class="col-sm-5"><label class="form-label">Importe</label><input name="amount" type="number" class="form-control" min="${Number(reservation.days_to_deadline) <= 0 ? Number(reservation.balance).toFixed(2) : '0.01'}" max="${Number(reservation.balance).toFixed(2)}" step="0.01" value="${Number(reservation.days_to_deadline) <= 0 ? Number(reservation.balance).toFixed(2) : ''}" required></div>
               <div class="col-sm-5"><label class="form-label">Método</label><select name="paymentMethod" class="form-select" required>${methodOptions()}</select></div>
               <div class="col-sm-2 d-flex align-items-end"><button class="btn btn-primary w-100" type="submit">Guardar</button></div>
             </div>
           </form>`
        : ''

    let guaranteeForm = ''
    if (guarantee.paid_amount <= 0 && !isCancelled) {
        guaranteeForm = `<form class="finance-form" data-action="guarantee-payment">
          <h4 class="h6">Registrar pago de garantía</h4>
          <p class="small text-secondary">Importe requerido: ${formatMoney(guarantee.expected_amount)}.</p>
          <div class="row g-2">
            <div class="col-sm-5"><label class="form-label">Importe</label><input name="amount" type="number" class="form-control" min="${Number(guarantee.expected_amount).toFixed(2)}" max="${Number(guarantee.expected_amount).toFixed(2)}" step="0.01" value="${Number(guarantee.expected_amount).toFixed(2)}" required></div>
            <div class="col-sm-5"><label class="form-label">Método</label><select name="paymentMethod" class="form-select" required>${methodOptions()}</select></div>
            <div class="col-sm-2 d-flex align-items-end"><button class="btn btn-outline-primary w-100" type="submit">Registrar</button></div>
          </div>
        </form>`
    } else if (guarantee.paid_amount > 0) {
        const remaining = Number(guarantee.refundable_amount)
        const incidentForm = remaining > 0
            ? `<form class="finance-form" data-action="incident">
                 <h4 class="h6">Registrar incidencia y retención</h4>
                 <div class="row g-2">
                   <div class="col-md-4"><label class="form-label">Tipo</label><select name="category" class="form-select" required>
                     <option value="mobiliario">Daño a mobiliario</option><option value="brincolin">Daño al brincolín</option>
                     <option value="limpieza_extraordinaria">Limpieza extraordinaria</option><option value="otro">Otro</option>
                   </select></div>
                   <div class="col-md-3"><label class="form-label">Importe retenido</label><input name="amount" type="number" class="form-control" min="0" max="${remaining.toFixed(2)}" step="0.01" required></div>
                   <div class="col-md-5"><label class="form-label">Motivo / observación</label><input name="description" class="form-control" maxlength="500" required></div>
                   <div class="col-12 text-end"><button class="btn btn-outline-warning" type="submit">Guardar incidencia</button></div>
                 </div>
               </form>`
            : ''
        const refundForm = remaining > 0
            ? `<form class="finance-form" data-action="refund">
                 <h4 class="h6">Registrar devolución</h4>
                 <p class="small text-secondary">Disponible: ${formatMoney(remaining)}. Método original: ${escapeHtml(methodNames[guarantee.payment_method] || guarantee.payment_method)}.</p>
                 <div class="row g-2">
                   <div class="col-sm-5"><label class="form-label">Importe devuelto</label><input name="amount" type="number" class="form-control" min="0.01" max="${remaining.toFixed(2)}" step="0.01" value="${guarantee.retained_amount > 0 ? '' : remaining.toFixed(2)}" required></div>
                   <div class="col-sm-5"><label class="form-label">Método</label><select name="paymentMethod" class="form-select" disabled>${methodOptions(guarantee.payment_method)}</select></div>
                   <div class="col-sm-2 d-flex align-items-end"><button class="btn btn-outline-success w-100" type="submit">Devolver</button></div>
                 </div>
               </form>`
            : ''
        guaranteeForm = `${incidentForm}${refundForm}`
    }

    return `<article class="reservation-card" data-reservation-id="${Number(reservation.id)}" data-reservation-type="${escapeHtml(reservation.reservation_type)}"
        data-search="${escapeHtml(`${reservation.reservation_code} ${reservation.client_name} ${reservation.room_name} ${reservation.event_date} ${reservation.reservation_type}`.toLowerCase())}">
      <div class="d-flex flex-wrap justify-content-between align-items-start gap-2">
        <div><h2 class="mb-1">${escapeHtml(reservation.reservation_code)} · ${escapeHtml(reservation.room_name)}</h2>
          <div class="small text-secondary">${escapeHtml(reservation.event_date)} · ${timeLabel} · Registró: ${escapeHtml(reservation.cashier_name)}</div>
        </div>
        <div class="d-flex flex-wrap gap-2">
          <span class="badge ${reservation.payment_status === 'liquidated' ? 'text-bg-success' : reservation.payment_alert ? 'text-bg-warning' : 'text-bg-primary'}">${escapeHtml(paymentStatusNames[reservation.payment_status])}</span>
          ${isCancelled ? '<span class="badge text-bg-secondary">Cancelada</span>' : ''}
        </div>
      </div>
      ${dueAlert}
      ${reservation.overpayment > 0
        ? `<div class="alert alert-info py-2 mt-3 mb-0">Los pagos registrados exceden el nuevo total por ${formatMoney(reservation.overpayment)}. Revisar el saldo a favor originado por el ajuste del paquete.</div>`
        : ''}

      ${reservation.reservation_type === 'salon' ? `<section class="reservation-section">
        <h3>Tipo de evento</h3>
        <p class="mb-1">${escapeHtml({
            children: 'Evento infantil (solo niños)',
            adults: 'Evento adultos (solo adultos)',
            mixed: 'Evento normal (mixto: niños y adultos)'
        }[reservation.event_audience] || 'No especificado')}</p>
        ${reservation.event_audience === 'children'
            ? `<p class="small text-secondary mb-0">Responsable de vigilar a los niños: ${escapeHtml(reservation.child_supervisor_name || '')}</p>`
            : ''}
      </section>` : ''}

      <section class="reservation-section">
        <h3>Responsable del evento</h3>
        <p class="small text-secondary">${responsibilityNote}</p>
        ${!isCancelled ? `<form class="row g-2 align-items-end" data-action="responsible">
          <div class="col-md-5"><label class="form-label">Nombre completo</label><input name="name" class="form-control" maxlength="120" value="${escapeHtml(reservation.client_name)}" required></div>
          <div class="col-md-4"><label class="form-label">Teléfono</label><input name="phone" class="form-control" maxlength="30" value="${escapeHtml(reservation.client_phone)}" required></div>
          <div class="col-md-3"><button class="btn btn-outline-primary" type="submit">Actualizar responsable</button></div>
        </form>` : `<div>${escapeHtml(reservation.client_name)} · ${escapeHtml(reservation.client_phone)}</div>`}
      </section>

      <section class="reservation-section">
        <h3>Pagos de la reserva</h3>
        <div class="finance-grid mb-3">
          <div class="finance-stat"><span>Total</span><strong>${formatMoney(reservation.total_cost)}</strong></div>
          <div class="finance-stat"><span>Anticipo mínimo (50%)</span><strong>${formatMoney(reservation.advance_required)}</strong></div>
          <div class="finance-stat"><span>Pagado</span><strong>${formatMoney(reservation.amount_paid)}</strong></div>
          <div class="finance-stat"><span>Saldo pendiente</span><strong>${formatMoney(reservation.balance)}</strong></div>
        </div>
        <p class="small text-secondary">Liquidación: ${escapeHtml(reservation.liquidation_deadline)} · Estado: ${escapeHtml(paymentStatusNames[reservation.payment_status])}</p>
        ${paymentForm}
        <div class="mt-3">${renderPayments(reservation.payments)}</div>
      </section>

      <section class="reservation-section">
        <h3>Depósito de garantía · ${escapeHtml(guaranteeStatusNames[guarantee.status])}</h3>
        <div class="finance-grid mb-3">
          <div class="finance-stat"><span>Importe acordado</span><strong>${formatMoney(guarantee.expected_amount)}</strong></div>
          <div class="finance-stat"><span>Pagado</span><strong>${formatMoney(guarantee.paid_amount)}</strong></div>
          <div class="finance-stat"><span>Retenido</span><strong>${formatMoney(guarantee.retained_amount)}</strong></div>
          <div class="finance-stat"><span>Devuelto</span><strong>${formatMoney(guarantee.refunded_amount)}</strong></div>
        </div>
        ${guarantee.paid_amount > 0 ? `<p class="small text-secondary">Pago original: ${escapeHtml(methodNames[guarantee.payment_method] || guarantee.payment_method)} · ${escapeHtml(guarantee.paid_at || '')} · Registró: ${escapeHtml(guarantee.recorded_by || '')}</p>` : ''}
        <div class="finance-forms">${guaranteeForm}</div>
        <div class="mt-3">${renderGuaranteeHistory(reservation.incidents, reservation.refunds)}</div>
      </section>
    </article>`
}

function renderList() {
    const search = document.getElementById('reservationSearch').value.trim().toLowerCase()
    const filtered = reservations.filter(reservation =>
        `${reservation.reservation_code} ${reservation.client_name} ${reservation.room_name} ${reservation.event_date}`.toLowerCase().includes(search)
    )
    document.getElementById('reservationCount').textContent = `${filtered.length} de ${reservations.length} reserva(s)`
    reservationList.innerHTML = filtered.map(renderReservation).join('') ||
        '<div class="empty-state">No hay reservas que coincidan con la búsqueda.</div>'
}

async function loadReservations() {
    reservationList.innerHTML = '<div class="empty-state">Cargando reservas y movimientos financieros…</div>'
    const data = await requestJson('/api/admin/reservas')
    reservations = data.reservations
    document.getElementById('guaranteePercent').value = Number(data.guaranteePercent).toFixed(2)
    renderList()
}

document.getElementById('reservationSearch').addEventListener('input', renderList)
document.getElementById('guaranteeConfigForm').addEventListener('submit', async event => {
    event.preventDefault()
    const percent = Number(document.getElementById('guaranteePercent').value)
    try {
        const result = await requestJson('/api/admin/reservas/configuracion/garantia', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ percent })
        })
        showToast(result.message)
    } catch (error) {
        showToast(error.message)
    }
})

reservationList.addEventListener('submit', async event => {
    const form = event.target.closest('form[data-action]')
    if (!form) return
    event.preventDefault()
    const card = form.closest('[data-reservation-id]')
    const id = Number(card.dataset.reservationId)
    const type = card.dataset.reservationType
    const fields = new FormData(form)
    const action = form.dataset.action
    let path = ''
    let method = 'POST'
    let body = {}
    if (action === 'responsible') {
        path = `/api/admin/reservas/${type}/${id}/responsable`
        method = 'PUT'
        body = { name: fields.get('name'), phone: fields.get('phone') }
    } else if (action === 'payment') {
        path = `/api/admin/reservas/${type}/${id}/pagos`
        body = { amount: Number(fields.get('amount')), paymentMethod: fields.get('paymentMethod') }
    } else if (action === 'guarantee-payment') {
        path = `/api/admin/reservas/${type}/${id}/garantia/pago`
        body = { amount: Number(fields.get('amount')), paymentMethod: fields.get('paymentMethod') }
    } else if (action === 'incident') {
        path = `/api/admin/reservas/${type}/${id}/garantia/incidencias`
        body = {
            category: fields.get('category'),
            amount: Number(fields.get('amount')),
            description: fields.get('description')
        }
    } else if (action === 'refund') {
        path = `/api/admin/reservas/${type}/${id}/garantia/devoluciones`
        body = {
            amount: Number(fields.get('amount')),
            paymentMethod: form.querySelector('[name="paymentMethod"]').value
        }
    } else return

    const submitButton = form.querySelector('button[type="submit"]')
    submitButton.disabled = true
    let result
    try {
        result = await requestJson(path, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        })
    } catch (error) {
        submitButton.disabled = false
        showToast(error.message)
        return
    }
    showToast(result.message)
    loadReservations().catch(error => showToast(`Movimiento guardado; no se pudo actualizar la vista: ${error.message}`))
})

loadReservations().catch(error => showToast(error.message))
