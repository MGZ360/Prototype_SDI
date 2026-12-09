// Aisla el codigo del ambito global.
(function () {
// Obtiene la ruta base del perfil.
const orderBoardProfileBase = document.body.dataset.profileBase || ''
// Busca el tablero de comandas.
const board = document.querySelector('[data-order-board]')
// Obtiene el rol del usuario.
const role = board.dataset.role
// Busca un elemento del tablero.
const cards = board.querySelector('.order-cards')
// Busca un elemento del tablero.
const historyCards = board.querySelector('[data-order-history]')
// Busca un elemento del tablero.
const historyMore = board.querySelector('[data-history-more]')
// Busca un elemento del tablero.
const serviceNotice = board.querySelector('[data-service-notice]')
// Guarda estados anteriores.
const previousStatuses = new Map()
// Controla el estado de carga.
let isLoading = false
// Controla el estado de carga.
let historyPage = 0
// Controla el estado de carga.
let isLoadingHistory = false

// Convierte texto seguro para HTML.
const escapeHtml = value => String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, character => ({

  '&': '&amp;',

  '<': '&lt;',

  '>': '&gt;',

  '"': '&quot;',

  "'": '&#39;'

})[character])

// Asigna una clase segun el estado.
const statusClass = status => ({

  'En espera': 'status-waiting',

  'En preparación': 'status-preparing',

  'Listo para entregar': 'status-ready',

  'Entregado': 'status-delivered',

  'No entregado': 'status-undelivered'

})[status] || 'status-waiting'

// Filtra comandas segun el rol.
const visibleOrders = orders => {

  if (role === 'cocina') {

    return orders.filter(order =>

      order.items.some(item => item.requires_preparation) &&

      order.fulfillment_status !== 'Entregado'

    )

  }

  if (role === 'expeditor') {

    return orders.filter(order => ['Listo para entregar', 'No entregado'].includes(order.fulfillment_status))

  }

  return orders

}

// Crea una linea de producto.
const renderLine = (item, order) => {

  const details = [

    ...(item.exclusions || []).map(name => `Sin ${name}`),

    ...(item.modifiers || []).map(name => `Extra: ${name}`),

    !item.requires_preparation ? 'Entrega inmediata · no requiere cocina' : ''

  ].filter(Boolean)

  const note = item.customer_notes

    ? `<div class="order-line-details order-line-note">Nota: ${escapeHtml(item.customer_notes)}</div>`

    : ''

  const action = role === 'cajero' && !item.requires_preparation && item.item_status === 'Listo para entregar'

    ? `<div class="order-actions"><button type="button" data-action="deliver-item" data-order="${order.id}" data-item="${item.id}">Entregar ahora · ${escapeHtml(item.product_name)}</button></div>`

    : ''


  return `<li class="order-line">
    <div class="order-line-title">${escapeHtml(item.quantity)} × ${escapeHtml(item.product_name)}</div>
    ${details.length ? `<div class="order-line-details">${details.map(escapeHtml).join(' · ')}</div>` : ''}
    ${note}
    ${action}
  </li>`

}

// Crea acciones segun el estado.
const renderActions = order => {

  const status = order.fulfillment_status

  if (role === 'cocina') {

    if (status === 'En espera') {

      return `<button type="button" data-action="preparation" data-order="${order.id}">Iniciar preparación</button>
        <button type="button" data-action="ready" data-order="${order.id}">Listo para entregar</button>`

    }

    if (status === 'En preparación') {

      return `<button type="button" data-action="ready" data-order="${order.id}">Listo para entregar</button>`

    }

  }

  if (role === 'expeditor' && status === 'Listo para entregar') {

    return `<button type="button" data-action="delivered" data-order="${order.id}">Marcar como entregado</button>`

  }

  if (role === 'cajero' && status === 'En espera') {

    return order.can_cancel

      ? `<button type="button" data-action="cancel" data-order="${order.id}">Cancelar comanda</button>`

      : '<span class="order-line-details">Cancelación vencida.</span>'

  }

  return ''

}

// Crea la tarjeta de una comanda.
const renderOrder = (order, isHistory = false) => {

  const badgeClass = statusClass(order.fulfillment_status)

  const alert = order.alert

    ? `<div class="order-alert">${escapeHtml(order.alert.message)}</div>`

    : ''

  const actions = renderActions(order)

  const deliveredAt = order.delivered_at

    ? `<div class="order-meta">Entregada: ${new Date(order.delivered_at).toLocaleString('es-MX')}</div>`

    : ''

  return `<article class="order-card ${badgeClass}">
    <div class="order-card-head">
      <div><h2>Mesa ${escapeHtml(order.table_number)}</h2><div class="order-code">${escapeHtml(order.order_code)} · ${new Date(order.created_at).toLocaleString('es-MX')}</div></div>
      <span class="status-badge ${badgeClass}">${escapeHtml(order.fulfillment_status)}</span>
    </div>
    <div class="order-customer">${escapeHtml(order.customer_name)}</div>
    <div class="order-meta">Total: ${new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(order.total))}</div>
    ${isHistory ? deliveredAt : ''}
    ${alert}
    <ul class="order-lines">${order.items.map(item => renderLine(item, order)).join('')}</ul>
    ${actions ? `<div class="order-actions">${actions}</div>` : ''}
  </article>`

}

// Carga el historial de comandas.
async function loadHistory(reset = false) {

  if (!historyCards || isLoadingHistory) return

  if (reset) historyPage = 0

  isLoadingHistory = true

  const requestedPage = historyPage + 1


  try {

    const response = await fetch(`${orderBoardProfileBase}/api/comandas?history=1&page=${requestedPage}`, {

      headers: { Accept: 'application/json' }

    })

    const data = await response.json()

    if (!response.ok) throw new Error(data.error || 'No se pudo cargar el historial.')


    const renderedOrders = data.orders.map(order => renderOrder(order, true)).join('')

    historyCards.innerHTML = reset || requestedPage === 1

      ? renderedOrders || '<p class="orders-empty">No hay comandas en el historial.</p>'

      : historyCards.innerHTML + renderedOrders

    historyPage = requestedPage

    historyMore.hidden = !data.hasMore

  } catch (error) {

    if (reset || historyPage === 0) {

      historyCards.innerHTML = `<p class="orders-empty">${escapeHtml(error.message || 'No se pudo cargar el historial.')}</p>`

    } else {

      window.alert(error.message || 'No se pudo cargar el historial.')

    }

  } finally {

    isLoadingHistory = false

  }

}

// Muestra cambios de entrega critica.
const announceChanges = orders => {

  if (!serviceNotice || !previousStatuses.size) return

  const changes = orders.filter(order =>

    order.fulfillment_status === 'No entregado' &&

    previousStatuses.get(String(order.id)) !== order.fulfillment_status

  )

  if (!changes.length) return

  const messages = changes.map(order =>

    `Alerta crítica: comanda ${order.order_code}, mesa ${order.table_number}, no entregada a tiempo.`

  )

  serviceNotice.textContent = messages.join(' ')

  serviceNotice.hidden = false

}

// Carga las comandas actuales.
async function loadOrders() {

  if (isLoading) return

  isLoading = true

  try {

    const response = await fetch(`${orderBoardProfileBase}/api/comandas`, { headers: { Accept: 'application/json' } })

    const data = await response.json()

    if (!response.ok) throw new Error(data.error || 'No se pudieron cargar las comandas.')


    announceChanges(data.orders)

    const visible = visibleOrders(data.orders)

    cards.innerHTML = visible.length

      ? visible.map(renderOrder).join('')

      : '<p class="orders-empty">No hay comandas para mostrar.</p>'

    for (const order of data.orders) previousStatuses.set(String(order.id), order.fulfillment_status)

  } catch (error) {

    cards.innerHTML = `<p class="orders-empty">${escapeHtml(error.message || 'No se pudieron cargar las comandas.')}</p>`

  } finally {

    isLoading = false

  }

}

// Maneja las acciones del tablero.
cards.addEventListener('click', async event => {

  const button = event.target.closest('[data-action]')

  if (!button) return


  const { action, order, item } = button.dataset

  const urls = {

    preparation: `/api/comandas/${order}/preparacion`,

    ready: `/api/comandas/${order}/listo`,

    delivered: `/api/comandas/${order}/entregar`,

    cancel: `/api/comandas/${order}/cancelar`,

    'deliver-item': `/api/comandas/${order}/items/${item}/entregar`

  }

  button.disabled = true

  try {

    const response = await fetch(`${orderBoardProfileBase}${urls[action]}`, { method: 'POST', headers: { Accept: 'application/json' } })

    const data = await response.json()

    if (!response.ok) throw new Error(data.error || 'No se pudo actualizar la comanda.')

    await loadOrders()

    if (action === 'delivered' || action === 'deliver-item') await loadHistory(true)

  } catch (error) {

    window.alert(error.message || 'No se pudo actualizar la comanda.')

    button.disabled = false

  }

})

// Activa la carga adicional del historial.
if (historyMore) historyMore.addEventListener('click', () => loadHistory())
// Inicia carga y actualizacion periodica.
loadOrders()
// Inicia carga y actualizacion periodica.
loadHistory(true)
// Inicia carga y actualizacion periodica.
window.setInterval(loadOrders, 5000)

})()
