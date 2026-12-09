const profileBase = document.body.dataset.profileBase || ''
const salesType = document.getElementById('salesType')
const salesRows = document.getElementById('salesRows')
const salesSummary = document.getElementById('salesSummary')
const salesError = document.getElementById('salesError')
const typeNames = {
    restaurante: 'Restaurante',
    salones: 'Renta de salón',
    brincolines: 'Renta de brincolín'
}

const escapeHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character])

const formatMoney = value => new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN'
}).format(Number(value || 0))

async function loadSales() {
    salesError.classList.add('d-none')
    salesSummary.textContent = 'Cargando ventas…'
    salesRows.innerHTML = '<tr><td colspan="8" class="text-center text-secondary">Cargando historial…</td></tr>'
    try {
        const response = await fetch(`${profileBase}/api/admin/ventas?tipo=${encodeURIComponent(salesType.value)}`)
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'No se pudo cargar el historial de ventas.')
        renderSales(data.sales)
    } catch (error) {
        salesSummary.textContent = ''
        salesRows.innerHTML = ''
        salesError.textContent = error.message
        salesError.classList.remove('d-none')
    }
}

function renderSales(sales) {
    salesSummary.textContent = `${sales.length} transacciones`
    salesRows.innerHTML = sales.map(sale => {
        const incidentText = sale.sale_type === 'restaurante'
            ? 'No aplica'
            : sale.incidents || 'No'
        return `<tr>
          <td class="text-nowrap">${escapeHtml(sale.sale_date)}</td>
          <td>${escapeHtml(typeNames[sale.sale_type] || sale.sale_type)}</td>
          <td>${escapeHtml(sale.reference)}</td>
          <td>${escapeHtml(sale.description || '—')}</td>
          <td>${escapeHtml(sale.customer_name)}</td>
          <td>${escapeHtml(sale.employee_name)}</td>
          <td class="text-nowrap">${formatMoney(sale.total)}</td>
          <td>${escapeHtml(incidentText)}</td>
        </tr>`
    }).join('') || '<tr><td colspan="8" class="text-center text-secondary">No hay ventas o rentas finalizadas para este filtro.</td></tr>'
}

salesType.addEventListener('change', loadSales)
document.getElementById('refreshSales').addEventListener('click', loadSales)
loadSales()
