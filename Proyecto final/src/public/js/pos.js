// Guarda el catalogo de productos que entrega el servidor.
let products = []
// Guarda los productos que el cajero agrega a la comanda actual.
let cart = []
// Conserva el producto que se esta editando en el modal.
let selectedProduct = null
// Conserva la cantidad elegida para ese producto.
let modalQuantity = 1
// Guarda los identificadores de ingredientes que se excluiran.
let selectedExclusions = []
// Guarda los identificadores de extras seleccionados.
let selectedModifiers = []
// Permite cancelar el aviso anterior si se muestra uno nuevo.
let toastTimeout
const posProfileBase = document.body.dataset.profileBase || ''

// Convierte un importe a texto con formato de moneda mexicana.
const formatMoney = value => new Intl.NumberFormat('es-MX', {
  // Indica que el formato debe mostrar un importe monetario.
  style: 'currency',
  // Selecciona pesos mexicanos como moneda.
  currency: 'MXN'
// Convierte el valor a numero y usa cero si el dato esta vacio o no existe.
}).format(Number(value || 0))

// Suma los subtotales de todas las partidas del carrito.
const total = () => cart.reduce((sum, item) => sum + item.subtotal, 0)

// Descarga del servidor el catalogo y lo muestra agrupado por categorias.
async function loadCatalog() {
  try {
    // Solicita los productos y sus opciones al API del POS.
    const response = await fetch(`${posProfileBase}/api/pos/catalogo`)
    // Convierte el cuerpo de la respuesta a un objeto JavaScript.
    const data = await response.json()

    // Si el servidor indico error, usa su mensaje o uno predeterminado.
    if (!response.ok) {
      throw new Error(data.error || 'No se pudo cargar el menú del restaurante.')
    }

    // Conserva el catalogo recibido para usarlo en el resto de la pagina.
    products = data.products
    // Crea una lista sin categorias repetidas y agrega el filtro general.
    const categories = ['Todos', ...new Set(products.map(product => product.category))]
    // Obtiene el contenedor donde apareceran las pestanas de categorias.
    const categoryTabs = document.querySelector('#categoryTabs')

    // Genera un boton por categoria y marca como activa la opcion "Todos".
    categoryTabs.innerHTML = categories.map((category, index) => `
      <button type="button" class="${index === 0 ? 'active' : ''}" data-category="${escapeHtml(category)}">
        ${escapeHtml(category)}
      </button>
    `).join('')

    // Conecta cada pestana para cambiar la categoria mostrada.
    categoryTabs.querySelectorAll('button').forEach(button => {
      // Ejecuta el cambio cuando el usuario selecciona una categoria.
      button.addEventListener('click', () => {
        // Quita la marca activa de las demas pestanas.
        categoryTabs.querySelectorAll('button').forEach(tab => tab.classList.remove('active'))
        // Marca como activa la pestana seleccionada.
        button.classList.add('active')
        // Redibuja los productos con la categoria elegida.
        renderProducts(button.dataset.category)
      })
    })

    // Muestra inicialmente todos los productos.
    renderProducts('Todos')
  } catch (error) {
    // Informa al cajero si no fue posible obtener el catalogo.
    showToast(error.message || 'No se pudo cargar el menú del restaurante.')
  }
}

// Convierte caracteres especiales en entidades para evitar interpretarlos como HTML.
function escapeHtml(value) {
  // Define el reemplazo seguro para cada caracter especial.
  const characters = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }

  // Convierte el valor a texto y reemplaza los caracteres encontrados.
  return String(value || '').replace(/[&<>"']/g, character => characters[character])
}

// Filtra el catalogo y dibuja las tarjetas de productos correspondientes.
function renderProducts(category) {
  // Usa todos los productos o conserva solo los de la categoria seleccionada.
  const visibleProducts = category === 'Todos'
    ? products
    : products.filter(product => product.category === category)
  // Obtiene el contenedor de las tarjetas.
  const productGrid = document.querySelector('#productGrid')

  // Genera una tarjeta por producto o un mensaje si no hay resultados.
  // El HTML de esta plantilla se convierte en contenido visible del catalogo.
  productGrid.innerHTML = visibleProducts.length
    ? visibleProducts.map(product => `
      <article class="product-card" data-id="${product.id}">
        <small>${escapeHtml(product.category)}</small>
        <h3>${escapeHtml(product.name)}</h3>
        <p>${escapeHtml(product.description || '')}</p>
        <strong>${formatMoney(product.price)}</strong>
      </article>
    `).join('')
    : '<p>No hay productos disponibles.</p>'

  // Abre la personalizacion del producto al seleccionar su tarjeta.
  productGrid.querySelectorAll('.product-card').forEach(card => {
    card.addEventListener('click', () => openProduct(Number(card.dataset.id)))
  })
}

// Prepara y muestra el modal de personalizacion de un producto.
function openProduct(id) {
  // Busca en el catalogo el producto cuyo identificador se selecciono.
  selectedProduct = products.find(product => product.id === id)
  // No continua si el producto ya no esta en el catalogo local.
  if (!selectedProduct) return

  // Inicia la seleccion con una unidad y sin opciones personalizadas.
  modalQuantity = 1
  // Borra las exclusiones de la personalizacion anterior.
  selectedExclusions = []
  // Borra los extras de la personalizacion anterior.
  selectedModifiers = []

  // Muestra en el modal la categoria del producto.
  document.querySelector('#modalCategory').textContent = selectedProduct.category
  // Muestra en el modal el nombre del producto.
  document.querySelector('#modalName').textContent = selectedProduct.name
  // Muestra la descripcion o texto vacio si no existe.
  document.querySelector('#modalDescription').textContent = selectedProduct.description || ''
  document.querySelector('#productNotes').value = ''
  // Restablece en pantalla la cantidad inicial.
  document.querySelector('#modalQuantity').textContent = modalQuantity

  // Obtiene el contenedor de ingredientes personalizables.
  const ingredientOptions = document.querySelector('#ingredientOptions')
  // Genera opciones para los ingredientes o informa que no hay receta configurada.
  // La plantilla crea una casilla solo para ingredientes que se pueden quitar.
  ingredientOptions.innerHTML = selectedProduct.ingredients.length
    ? selectedProduct.ingredients.map(ingredient => `
      <label class="option-row ${ingredient.removable ? 'removable' : 'fixed'}" data-ingredient="${ingredient.id}">
        <span>${escapeHtml(ingredient.name)}</span>
        <span>${ingredient.removable === null ? 'Incluido / no modificable' : ingredient.removable ? 'Removible' : 'Fijo / no modificable'}</span>
        ${ingredient.removable ? '<input type="checkbox">' : ''}
      </label>
    `).join('')
    : 'No hay ingredientes configurados.'

  // Escucha los cambios en las opciones de ingredientes removibles.
  ingredientOptions.querySelectorAll('.removable').forEach(option => {
    // Actualiza la lista de exclusiones cuando cambia una casilla.
    option.addEventListener('change', () => {
      // Obtiene el identificador del ingrediente de la etiqueta.
      const ingredientId = Number(option.dataset.ingredient)
      // Lee si la casilla de exclusion esta marcada.
      const checked = option.querySelector('input').checked

      // Resalta visualmente la opcion si fue marcada.
      option.classList.toggle('selected', checked)
      // Agrega el ingrediente a excluir o lo elimina de la seleccion.
      selectedExclusions = checked
        ? [...selectedExclusions, ingredientId]
        : selectedExclusions.filter(id => id !== ingredientId)
      updateModalPrice()
    })
  })

  // Obtiene el contenedor donde se mostraran los extras.
  const modifierOptions = document.querySelector('#modifierOptions')
  // Genera una casilla por extra o indica que no hay extras disponibles.
  // Cada opcion presenta el precio adicional del modificador.
  modifierOptions.innerHTML = selectedProduct.modifiers.length
    ? selectedProduct.modifiers.map(modifier => `
      <label class="option-row removable" data-modifier="${modifier.id}">
        <span>${escapeHtml(modifier.name)}</span>
        <span>+${formatMoney(modifier.price)}</span>
        <input type="checkbox">
      </label>
    `).join('')
    : 'No hay extras configurados.'

  // Escucha los cambios en las casillas de extras.
  modifierOptions.querySelectorAll('.removable').forEach(option => {
    // Actualiza la seleccion de extras y el precio al marcar o desmarcar.
    option.addEventListener('change', () => {
      // Obtiene el identificador del extra seleccionado.
      const modifierId = Number(option.dataset.modifier)
      // Comprueba si la casilla del extra quedo marcada.
      const checked = option.querySelector('input').checked

      // Resalta visualmente el extra cuando esta seleccionado.
      option.classList.toggle('selected', checked)
      // Agrega el extra a la lista o lo quita si se desmarco.
      selectedModifiers = checked
        ? [...selectedModifiers, modifierId]
        : selectedModifiers.filter(id => id !== modifierId)
      updateModalPrice()
    })
  })

  // Calcula el precio inicial de la personalizacion.
  updateModalPrice()
  // Hace visible el modal del producto.
  document.querySelector('#productModal').hidden = false
}

// Devuelve los objetos de los extras que estan seleccionados actualmente.
function getSelectedModifiers() {
  return selectedProduct.modifiers.filter(modifier => selectedModifiers.includes(modifier.id))
}

// Suma el precio base del producto y el precio de sus extras seleccionados.
function getUnitPrice() {
  return Number(selectedProduct.price) +
    getSelectedModifiers().reduce((sum, modifier) => sum + Number(modifier.price), 0)
}

// Actualiza el precio del modal segun cantidad y extras seleccionados.
function updateModalPrice() {
  document.querySelector('#modalPrice').textContent = formatMoney(getUnitPrice() * modalQuantity)
}

// Conecta los botones para aumentar o disminuir la cantidad del producto.
document.querySelectorAll('[data-quantity]').forEach(button => {
  // Cambia la cantidad al hacer clic en uno de esos botones.
  button.addEventListener('click', () => {
    // Aplica el cambio sin permitir que la cantidad sea menor que uno.
    modalQuantity = Math.max(1, modalQuantity + Number(button.dataset.quantity))
    // Actualiza la cantidad que se muestra en el modal.
    document.querySelector('#modalQuantity').textContent = modalQuantity
    // Recalcula el precio para la cantidad actualizada.
    updateModalPrice()
  })
})

// Cierra el modal cuando el cajero cancela la personalizacion.
document.querySelector('#cancelProduct').addEventListener('click', () => {
  document.querySelector('#productModal').hidden = true
})

// Agrega al carrito el producto y las opciones configuradas en el modal.
document.querySelector('#addProduct').addEventListener('click', () => {
  // Calcula el precio por unidad con los extras seleccionados.
  const unitPrice = getUnitPrice()

  // Guarda una partida con cantidad, precio, subtotal y personalizacion.
  cart.push({
    // Conserva el identificador que el servidor necesita para validar el producto.
    productId: selectedProduct.id,
    // Conserva el nombre para mostrar la partida en la pantalla.
    name: selectedProduct.name,
    // Guarda cuantas unidades pidio el cajero.
    quantity: modalQuantity,
    // Guarda el precio por unidad con los extras.
    unitPrice,
    // Calcula el importe de la partida y lo redondea a dos decimales.
    subtotal: Number((unitPrice * modalQuantity).toFixed(2)),
    // Copia los identificadores de ingredientes excluidos.
    excludedIngredientIds: [...selectedExclusions],
    // Copia los identificadores de extras seleccionados.
    modifierIds: [...selectedModifiers],
    notes: document.querySelector('#productNotes').value.trim(),
    // Conserva los objetos de ingredientes excluidos para presentarlos en el carrito.
    ingredients: selectedProduct.ingredients.filter(ingredient =>
      selectedExclusions.includes(ingredient.id)
    ),
    // Conserva los objetos de extras seleccionados para presentarlos en el carrito.
    modifiers: getSelectedModifiers()
  })

  // Oculta el modal una vez que el producto fue agregado.
  document.querySelector('#productModal').hidden = true
  // Refresca la lista de partidas y el total.
  renderCart()
})

// Dibuja las partidas del carrito y actualiza el total de la comanda.
function renderCart() {
  // Obtiene el contenedor visual de los productos agregados.
  const orderItems = document.querySelector('#orderItems')

  // Genera una fila por partida o muestra el mensaje de carrito vacio.
  // Las plantillas interiores representan el contenido visible de cada partida.
  orderItems.innerHTML = cart.length
    ? cart.map((item, index) => {
      const exclusions = item.ingredients
        .map(ingredient => `Sin ${escapeHtml(ingredient.name)}`)
        .join(', ')
      const extras = item.modifiers
        .map(modifier => `+ ${escapeHtml(modifier.name)}`)
        .join(', ')
      const details = [exclusions, extras].filter(Boolean).join(' · ')
      const notes = item.notes ? `Nota: ${escapeHtml(item.notes)}` : ''

      return `
        <div class="order-item">
          <div class="order-item-head">
            <div><strong>${item.quantity} × ${escapeHtml(item.name)}</strong></div>
            <strong>${formatMoney(item.subtotal)}</strong>
          </div>
          <div class="order-item-details">${[details || 'Sin modificaciones', notes].filter(Boolean).join(' · ')}</div>
          <button class="remove-item" type="button" data-remove="${index}">Eliminar</button>
        </div>
      `
    }).join('')
    : '<div class="empty-order">Agrega productos desde el menú.</div>'

  // Conecta los botones que eliminan partidas individuales.
  orderItems.querySelectorAll('[data-remove]').forEach(button => {
    // Quita la partida elegida y vuelve a dibujar el carrito.
    button.addEventListener('click', () => {
      // Convierte el indice del boton a numero y elimina esa partida.
      cart.splice(Number(button.dataset.remove), 1)
      // Actualiza las partidas y el total despues de eliminar.
      renderCart()
    })
  })

  // Presenta el total calculado de todas las partidas.
  document.querySelector('#orderTotal').textContent = formatMoney(total())
}

// Vacia la comanda y reinicia el campo del importe pagado.
document.querySelector('#clearOrder').addEventListener('click', () => {
  // Elimina todas las partidas del carrito.
  cart = []
  // Actualiza la interfaz para mostrar que el carrito esta vacio.
  renderCart()
  // Limpia el monto que se habia capturado para el pago.
  document.querySelector('#amountPaid').value = ''
})

// Muestra el campo de importe solo para pagos en efectivo.
function updatePaymentFields() {
  const paymentMethod = document.querySelector('#paymentMethod').value
  const amountPaidField = document.querySelector('#amountPaidField')
  const amountPaidInput = document.querySelector('#amountPaid')
  const isCashPayment = paymentMethod === 'efectivo'

  amountPaidField.hidden = !isCashPayment
  amountPaidInput.required = isCashPayment
}

document.querySelector('#paymentMethod').addEventListener('change', updatePaymentFields)
updatePaymentFields()

// Muestra un mensaje temporal en la pantalla.
function showToast(message) {
  // Obtiene el elemento que funciona como notificacion.
  const toast = document.querySelector('#toast')
  // Inserta el mensaje como texto para evitar tratarlo como HTML.
  toast.textContent = message
  // Agrega la clase que hace visible la notificacion.
  toast.classList.add('show')

  // Cancela el temporizador previo para no ocultar antes el mensaje nuevo.
  clearTimeout(toastTimeout)
  // Oculta el mensaje despues de tres segundos y medio.
  toastTimeout = setTimeout(() => toast.classList.remove('show'), 3500)
}

// Valida y envia al servidor el pedido y los datos del pago.
document.querySelector('#payOrder').addEventListener('click', async () => {
  // Lee el numero de mesa y lo convierte a numero.
  const tableNumber = Number(document.querySelector('#tableNumber').value)
  // Lee el nombre del cliente y quita espacios al inicio y al final.
  const customerName = document.querySelector('#customerName').value.trim()

  // Impide continuar si falta la mesa o el nombre, o la mesa no esta en rango.
  if (!Number.isInteger(tableNumber) || tableNumber < 1 || tableNumber > 999 || !customerName) {
    // Explica al cajero que datos debe completar.
    showToast('Captura el número de mesa y el nombre del cliente.')
    // Detiene el envio mientras los datos sean invalidos.
    return
  }

  // Comprueba que haya al menos una partida en la comanda.
  if (!cart.length) {
    // Avisa que hace falta agregar un producto.
    showToast('Agrega al menos un producto a la comanda.')
    // Detiene el envio porque no se permiten pedidos vacios.
    return
  }

  // Para tarjeta y transferencia se registra el total como importe pagado.
  const paymentMethod = document.querySelector('#paymentMethod').value
  const amountPaid = paymentMethod === 'efectivo'
    ? Number(document.querySelector('#amountPaid').value)
    : Number(total().toFixed(2))
  // Comprueba que el importe sea valido y cubra el total.
  if (!Number.isFinite(amountPaid) || amountPaid < total()) {
    // Informa cual es el minimo que debe cubrir el pago.
    showToast(`El pago debe cubrir el total de ${formatMoney(total())}.`)
    // Detiene el envio mientras no alcance el total.
    return
  }

  // Prepara los datos del pedido en el formato que espera el API.
  const order = {
    // Incluye el numero de mesa capturado.
    tableNumber,
    // Incluye el cliente relacionado con la comanda.
    customerName,
    // Incluye el metodo seleccionado en el formulario.
    paymentMethod,
    // Incluye el monto recibido o pagado.
    amountPaid,
    // Envia de cada partida los identificadores y selecciones que valida el servidor.
    items: cart.map(item => ({
      productId: item.productId,
      quantity: item.quantity,
      excludedIngredientIds: item.excludedIngredientIds,
      modifierIds: item.modifierIds,
      notes: item.notes
    }))
  }

  try {
    // Envia el pedido al servidor usando una solicitud POST con JSON.
    const response = await fetch(`${posProfileBase}/api/pos/pedidos`, {
      // Indica que se crea un pedido nuevo.
      method: 'POST',
      // Informa al servidor que el cuerpo tiene formato JSON.
      headers: { 'Content-Type': 'application/json' },
      // Serializa el objeto del pedido para transmitirlo en la solicitud.
      body: JSON.stringify(order)
    })
    // Convierte la respuesta del servidor a un objeto.
    const data = await response.json()

    // Trata cualquier respuesta HTTP fallida como un error visible.
    if (!response.ok) {
      const error = new Error(data.error || 'No se pudo registrar el pedido.')
      error.code = data.code
      error.unavailableProductIds = data.unavailableProductIds || []
      throw error
    }

    // Completa el resumen con los datos del cliente y el resultado del cobro.
    document.querySelector('#confirmationCustomer').textContent = customerName
    // Muestra la mesa de la comanda registrada.
    document.querySelector('#confirmationTable').textContent = tableNumber
    // Muestra el importe que entrego o pago el cliente.
    document.querySelector('#confirmationPaid').textContent = formatMoney(amountPaid)
    // Muestra el cambio calculado por el servidor.
    document.querySelector('#confirmationChange').textContent = formatMoney(data.change)
    // Limpia el carrito despues de guardar correctamente el pedido.
    cart = []
    // Refleja en pantalla que la comanda quedo vacia.
    renderCart()
    // Limpia el monto pagado para la siguiente venta.
    document.querySelector('#amountPaid').value = ''
    // Abre el resumen y lo mantiene visible hasta que se presione Cerrar.
    document.querySelector('#paymentConfirmation').hidden = false
    document.querySelector('#closePaymentConfirmation').focus()
  } catch (error) {
    if (error.code === 'CATALOG_PRODUCT_UNAVAILABLE') {
      const unavailableIds = new Set(error.unavailableProductIds.map(Number))
      cart = cart.filter(item => !unavailableIds.has(Number(item.productId)))
      renderCart()
      await loadCatalog()
    }
    // Muestra el error de servidor o de conexion al cajero.
    showToast(error.message || 'No se pudo registrar el pedido.')
  }
})

// Cierra el resumen de pago solamente al presionar el boton Cerrar.
document.querySelector('#closePaymentConfirmation').addEventListener('click', () => {
  document.querySelector('#paymentConfirmation').hidden = true
})

// Carga el menu automaticamente al iniciar este script.
loadCatalog()
