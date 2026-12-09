const profileBase = document.body.dataset.profileBase || ''
const catalog = JSON.parse(document.querySelector('#catalogData').textContent)

const selectedIds = selector => [...document.querySelectorAll(selector)]
  .filter(input => input.checked)
  .map(input => Number(input.value))

async function submitJson(url, method, body) {
  const response = await fetch(`${profileBase}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'No se pudo completar la operación.')
  return data
}

function resetProductForm() {
  document.querySelector('#catalogProductId').value = ''
  document.querySelector('#catalogProductName').value = ''
  document.querySelector('#catalogProductCategory').value = ''
  document.querySelector('#catalogProductPrice').value = ''
  document.querySelector('#catalogProductDescription').value = ''
  document.querySelector('#catalogRequiresPreparation').checked = true
  document.querySelector('#catalogActive').checked = true
  document.querySelectorAll('#recipeIngredients input, #catalogModifiers input')
    .forEach(input => { input.checked = false })
  setRecipeIngredientsOpen(false)
}

const recipeIngredients = document.querySelector('#recipeIngredients')
const recipeIngredientsPanel = document.querySelector('#recipeIngredientsPanel')
const recipeIngredientsToggle = document.querySelector('#toggleRecipeIngredients')

function setRecipeIngredientsOpen(isOpen) {
  recipeIngredientsPanel.hidden = !isOpen
  recipeIngredientsToggle.setAttribute('aria-expanded', String(isOpen))
}

recipeIngredientsToggle.addEventListener('click', () => {
  setRecipeIngredientsOpen(recipeIngredientsPanel.hidden)
})

recipeIngredients.addEventListener('change', event => {
  const checkbox = event.target.closest('input[type="checkbox"]')
  if (!checkbox) return

  const ingredientId = checkbox.dataset.ingredientId
  const selectedCheckbox = recipeIngredients.querySelector(
    `[data-recipe-selected][data-ingredient-id="${ingredientId}"]`
  )
  const typeCheckboxes = recipeIngredients.querySelectorAll(
    `[data-recipe-type][data-ingredient-id="${ingredientId}"]`
  )

  if (checkbox.hasAttribute('data-recipe-selected')) {
    if (!checkbox.checked) typeCheckboxes.forEach(typeCheckbox => { typeCheckbox.checked = false })
    return
  }

  if (checkbox.checked) {
    selectedCheckbox.checked = true
    typeCheckboxes.forEach(typeCheckbox => {
      if (typeCheckbox !== checkbox) typeCheckbox.checked = false
    })
  }
})

document.querySelector('#resetCatalogProduct').addEventListener('click', resetProductForm)

document.querySelectorAll('[data-edit-product]').forEach(button => {
  button.addEventListener('click', () => {
    const product = catalog.products.find(item => item.id === Number(button.dataset.editProduct))
    if (!product) return
    document.querySelector('#catalogProductId').value = product.id
    document.querySelector('#catalogProductName').value = product.name
    document.querySelector('#catalogProductCategory').value = product.category_id || ''
    document.querySelector('#catalogProductPrice').value = product.price
    document.querySelector('#catalogProductDescription').value = product.description || ''
    document.querySelector('#catalogRequiresPreparation').checked = Boolean(product.requires_preparation)
    document.querySelector('#catalogActive').checked = Boolean(product.active)
    document.querySelectorAll('[data-recipe-selected]').forEach(input => {
      input.checked = product.ingredients.some(item => item.id === Number(input.dataset.ingredientId))
    })
    document.querySelectorAll('[data-recipe-type]').forEach(input => {
      const ingredient = product.ingredients.find(item => item.id === Number(input.dataset.ingredientId))
      const type = ingredient && ingredient.removable !== null
        ? (Boolean(ingredient.removable) ? 'movable' : 'fixed')
        : ''
      input.checked = input.dataset.recipeType === type
    })
    setRecipeIngredientsOpen(product.ingredients.length > 0)
    document.querySelectorAll('[data-modifier]').forEach(input => {
      input.checked = product.modifiers.some(item => item.id === Number(input.value))
    })
  })
})

document.querySelector('#productCatalogForm').addEventListener('submit', async event => {
  event.preventDefault()
  const productId = document.querySelector('#catalogProductId').value
  const payload = {
    name: document.querySelector('#catalogProductName').value.trim(),
    categoryId: Number(document.querySelector('#catalogProductCategory').value),
    price: Number(document.querySelector('#catalogProductPrice').value),
    description: document.querySelector('#catalogProductDescription').value.trim(),
    recipeIngredientIds: [...document.querySelectorAll('[data-recipe-selected]:checked')]
      .map(input => Number(input.dataset.ingredientId)),
    fixedIngredientIds: [...document.querySelectorAll('[data-recipe-type]:checked')]
      .filter(input => input.dataset.recipeType === 'fixed')
      .map(input => Number(input.dataset.ingredientId)),
    movableIngredientIds: [...document.querySelectorAll('[data-recipe-type]:checked')]
      .filter(input => input.dataset.recipeType === 'movable')
      .map(input => Number(input.dataset.ingredientId)),
    modifierIds: selectedIds('[data-modifier]'),
    requiresPreparation: document.querySelector('#catalogRequiresPreparation').checked,
    active: document.querySelector('#catalogActive').checked
  }
  try {
    await submitJson(
      productId ? `/api/admin/pos/productos/${productId}` : '/api/admin/pos/productos',
      productId ? 'PUT' : 'POST',
      payload
    )
    window.location.reload()
  } catch (error) {
    alert(error.message)
  }
})

document.querySelector('#categoryForm').addEventListener('submit', async event => {
  event.preventDefault()
  try {
    await submitJson('/api/admin/pos/categorias', 'POST', {
      name: document.querySelector('#categoryName').value.trim()
    })
    window.location.reload()
  } catch (error) {
    alert(error.message)
  }
})

document.querySelector('#ingredientForm').addEventListener('submit', async event => {
  event.preventDefault()
  try {
    await submitJson('/api/admin/pos/ingredientes', 'POST', {
      name: document.querySelector('#ingredientName').value.trim(),
      stockQuantity: Number(document.querySelector('#ingredientStock').value),
      unit: document.querySelector('#ingredientUnit').value.trim(),
      minimumStock: Number(document.querySelector('#ingredientMinimum').value)
    })
    window.location.reload()
  } catch (error) {
    alert(error.message)
  }
})

document.querySelectorAll('[data-update-inventory]').forEach(button => {
  button.addEventListener('click', async () => {
    const row = button.closest('[data-inventory-row]')
    const stockInput = row.querySelector('[data-inventory-stock]')
    const minimumInput = row.querySelector('[data-inventory-minimum]')
    if (!stockInput.reportValidity() || !minimumInput.reportValidity()) return

    const payload = {
      stockQuantity: Number(stockInput.value),
      unit: row.querySelector('[data-inventory-unit]').value.trim(),
      minimumStock: Number(minimumInput.value)
    }
    try {
      await submitJson(
        `/api/admin/pos/ingredientes/${button.dataset.updateInventory}/inventario`,
        'PUT',
        payload
      )
      window.location.reload()
    } catch (error) {
      alert(error.message)
    }
  })
})

document.querySelector('#modifierForm').addEventListener('submit', async event => {
  event.preventDefault()
  try {
    await submitJson('/api/admin/pos/modificadores', 'POST', {
      name: document.querySelector('#modifierName').value.trim(),
      price: Number(document.querySelector('#modifierPrice').value)
    })
    window.location.reload()
  } catch (error) {
    alert(error.message)
  }
})
