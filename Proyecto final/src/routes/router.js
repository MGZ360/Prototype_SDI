const express = require('express')
const router = express.Router()
const conexion = require('../database/db')
const authController = require('../controllers/authController')
const rentalController = require('../controllers/rentalController')
const reservationFinanceController = require('../controllers/reservationFinanceController')
const inflatableController = require('../controllers/inflatableController')
const roomInventoryController = require('../controllers/roomInventoryController')
const maintenanceController = require('../controllers/maintenanceController')
const posController = require('../controllers/posController')
const orderController = require('../controllers/orderController')
const salesController = require('../controllers/salesController')

// Cada perfil usa una ruta propia para que el navegador envíe solo su cookie a cada pestaña.
router.use((req, res, next) => {
    res.locals.profileBase = ''
    const profileMatch = req.url.match(/^\/p\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?=\/|$)/i)
    if (!profileMatch) return next()

    const profileId = profileMatch[1]
    const profileBase = `/p/${profileId}`
    req.profileId = profileId
    req.profileBase = profileBase
    res.locals.profileBase = profileBase

    const suffix = req.url.slice(profileMatch[0].length)
    req.url = suffix.startsWith('?') ? `/${suffix}` : (suffix || '/')

    const redirect = res.redirect.bind(res)
    res.redirect = (location) => {
        if (typeof location === 'string' && location.startsWith('/') && !location.startsWith('/login')) {
            location = `${profileBase}${location}`
        }
        return redirect(location)
    }

    return next()
})

// Redirige al panel correspondiente al rol del usuario autenticado
router.get('/', authController.isAuthenticated, (req, res) => {
    return res.redirect(`/${req.user.role}`)
})

/* Actualiza el nombre de un usuario
router.post('/users/:id/name',authController.isAuthenticated,(req,res)=>{
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : ''
    const userId = Number(req.params.id)

    if(!Number.isInteger(userId) || userId < 1 || !name || name.length > 100){
        return res.redirect('/')
    }

    conexion.query('UPDATE Users SET name = ? WHERE id = ?',[name,userId],(error)=>{
        if(error){
            console.error(error)
            return res.sendStatus(500)
        }
        res.redirect('/?updated=1')
    })
})
*/

// formulario de inicio de sesion
router.get('/login',(req,res)=>{
    res.render('login',{alert:false})
})


router.get('/register2', authController.isAuthenticated, authController.authorize(['admin']), (req, res) => {
    res.redirect('/register')
})

// panel de administracion para administradores
router.get('/admin', authController.isAuthenticated, authController.authorize(['admin']), (req, res) => {
    posController.renderAdmin(req, res)
})
router.get('/admin/salones', authController.isAuthenticated, authController.authorize(['admin']), roomInventoryController.renderPage)
router.get('/api/admin/salones/inventario', authController.isAuthenticated, authController.authorize(['admin']), roomInventoryController.getInventory)
router.post('/api/admin/salones', authController.isAuthenticated, authController.authorize(['admin']), roomInventoryController.saveRoom)
router.put('/api/admin/salones/:id', authController.isAuthenticated, authController.authorize(['admin']), roomInventoryController.saveRoom)
router.put('/api/admin/salones/:id/activo', authController.isAuthenticated, authController.authorize(['admin']), roomInventoryController.setRoomActive)
router.get('/admin/reservas', authController.isAuthenticated, authController.authorize(['admin']), reservationFinanceController.renderAdminReservations)
router.get('/admin/ventas', authController.isAuthenticated, authController.authorize(['admin']), salesController.renderSales)
router.get('/api/admin/ventas', authController.isAuthenticated, authController.authorize(['admin']), salesController.listSales)
router.get('/api/admin/reservas', authController.isAuthenticated, authController.authorize(['admin']), reservationFinanceController.listReservations)
router.put('/api/admin/reservas/:id/responsable', authController.isAuthenticated, authController.authorize(['admin']), reservationFinanceController.updateResponsible)
router.post('/api/admin/reservas/:id/pagos', authController.isAuthenticated, authController.authorize(['admin']), reservationFinanceController.recordPayment)
router.post('/api/admin/reservas/:id/garantia/pago', authController.isAuthenticated, authController.authorize(['admin']), reservationFinanceController.recordGuaranteePayment)
router.post('/api/admin/reservas/:id/garantia/incidencias', authController.isAuthenticated, authController.authorize(['admin']), reservationFinanceController.recordIncident)
router.post('/api/admin/reservas/:id/garantia/devoluciones', authController.isAuthenticated, authController.authorize(['admin']), reservationFinanceController.recordRefund)
router.put('/api/admin/reservas/:type/:id/responsable', authController.isAuthenticated, authController.authorize(['admin']), reservationFinanceController.updateResponsible)
router.post('/api/admin/reservas/:type/:id/pagos', authController.isAuthenticated, authController.authorize(['admin']), reservationFinanceController.recordPayment)
router.post('/api/admin/reservas/:type/:id/garantia/pago', authController.isAuthenticated, authController.authorize(['admin']), reservationFinanceController.recordGuaranteePayment)
router.post('/api/admin/reservas/:type/:id/garantia/incidencias', authController.isAuthenticated, authController.authorize(['admin']), reservationFinanceController.recordIncident)
router.post('/api/admin/reservas/:type/:id/garantia/devoluciones', authController.isAuthenticated, authController.authorize(['admin']), reservationFinanceController.recordRefund)
router.put('/api/admin/reservas/configuracion/garantia', authController.isAuthenticated, authController.authorize(['admin']), reservationFinanceController.updateGuaranteePercent)

router.get('/api/admin/pos/catalogo', authController.isAuthenticated, authController.authorize(['admin']), posController.getAdminCatalog)
router.post('/api/admin/pos/categorias', authController.isAuthenticated, authController.authorize(['admin']), posController.createCategory)
router.post('/api/admin/pos/ingredientes', authController.isAuthenticated, authController.authorize(['admin']), posController.createIngredient)
router.put('/api/admin/pos/ingredientes/:id/inventario', authController.isAuthenticated, authController.authorize(['admin']), posController.updateIngredientInventory)
router.post('/api/admin/pos/modificadores', authController.isAuthenticated, authController.authorize(['admin']), posController.createModifier)
router.post('/api/admin/pos/productos', authController.isAuthenticated, authController.authorize(['admin']), posController.createProduct)
router.put('/api/admin/pos/productos/:id', authController.isAuthenticated, authController.authorize(['admin']), posController.updateProduct)

// cambio de contrasena de un usuario solo siendo administradores
router.post(
    '/admin/users/:id/password',
    authController.isAuthenticated,
    authController.authorize(['admin']),
    authController.changeUserPassword
)

// formulario de registro
router.get('/register', authController.isAuthenticated, authController.authorize(['admin']), (req, res) => {
    res.render('register', { alert: false })
})

// vista del cajero
router.get('/cajero', authController.isAuthenticated, authController.authorize(['cajero']), (req, res) => {
    res.render('cajero', { user: req.user })
})

// POS de restaurante y procesamiento de comandas
router.get('/pos', authController.isAuthenticated, authController.authorize(['cajero']), posController.renderPage)
router.get('/api/pos/catalogo', authController.isAuthenticated, authController.authorize(['cajero']), posController.getCatalog)
router.post('/api/pos/pedidos', authController.isAuthenticated, authController.authorize(['cajero']), posController.createOrder)
router.get('/api/comandas', authController.isAuthenticated, authController.authorize(['cajero', 'cocina', 'expeditor']), orderController.listOrders)
router.post('/api/comandas/:id/preparacion', authController.isAuthenticated, authController.authorize(['cocina']), orderController.startPreparation)
router.post('/api/comandas/:id/listo', authController.isAuthenticated, authController.authorize(['cocina']), orderController.markReady)
router.post('/api/comandas/:id/entregar', authController.isAuthenticated, authController.authorize(['expeditor']), orderController.markDelivered)
router.post('/api/comandas/:id/items/:itemId/entregar', authController.isAuthenticated, authController.authorize(['cajero']), orderController.deliverImmediateItem)
router.post('/api/comandas/:id/cancelar', authController.isAuthenticated, authController.authorize(['cajero']), orderController.cancelOrder)

// vista y API de renta de salones
router.get('/salones', authController.isAuthenticated, authController.authorize(['cajero']), rentalController.renderPage)
router.get('/api/salones/disponibilidad', authController.isAuthenticated, authController.authorize(['cajero']), rentalController.getAvailability)
router.get('/api/salones/calendario', authController.isAuthenticated, authController.authorize(['cajero']), rentalController.getCalendar)
router.get('/api/salones/alimentos', authController.isAuthenticated, authController.authorize(['cajero']), rentalController.getFoods)
router.get('/api/salones/configuracion', authController.isAuthenticated, authController.authorize(['cajero']), rentalController.getRentalConfiguration)
router.post('/api/salones/reservas', authController.isAuthenticated, authController.authorize(['cajero']), rentalController.createReservation)

// Catalogo, disponibilidad y apartados diarios de brincolines.
router.get('/brincolines', authController.isAuthenticated, authController.authorize(['admin', 'cajero']), inflatableController.renderPage)
router.get('/api/brincolines/catalogo', authController.isAuthenticated, authController.authorize(['admin', 'cajero']), inflatableController.getCatalog)
router.get('/api/brincolines/configuracion', authController.isAuthenticated, authController.authorize(['admin', 'cajero']), inflatableController.getRentalConfiguration)
router.get('/api/brincolines/reservas', authController.isAuthenticated, authController.authorize(['admin', 'cajero']), inflatableController.listReservations)
router.post('/api/brincolines/reservas', authController.isAuthenticated, authController.authorize(['admin', 'cajero']), inflatableController.createReservation)
router.post('/api/brincolines/reservas/:id/cancelar', authController.isAuthenticated, authController.authorize(['admin', 'cajero']), inflatableController.cancelReservation)
router.post('/api/brincolines/reservas/:id/entrega', authController.isAuthenticated, authController.authorize(['admin']), inflatableController.markDelivered)
router.post('/api/brincolines/reservas/:id/recogida', authController.isAuthenticated, authController.authorize(['admin', 'limpieza']), inflatableController.markCollected)
router.get('/api/admin/brincolines/inventario', authController.isAuthenticated, authController.authorize(['admin']), inflatableController.getAdminInventory)
router.post('/api/admin/brincolines/modelos', authController.isAuthenticated, authController.authorize(['admin']), inflatableController.createOrUpdateModel)
router.put('/api/admin/brincolines/modelos/:id', authController.isAuthenticated, authController.authorize(['admin']), inflatableController.createOrUpdateModel)
router.put('/api/admin/brincolines/modelos/:id/activo', authController.isAuthenticated, authController.authorize(['admin']), inflatableController.setModelActive)
router.post('/api/admin/brincolines/modelos/:id/equipos', authController.isAuthenticated, authController.authorize(['admin']), inflatableController.addUnits)
router.put('/api/admin/brincolines/equipos/:id/inspeccion', authController.isAuthenticated, authController.authorize(['admin']), inflatableController.approveInspection)
router.put('/api/admin/brincolines/politica-cancelacion', authController.isAuthenticated, authController.authorize(['admin']), inflatableController.updateCancellationSetting)

// Seccion aislada para el personal de limpieza.
router.get('/seccion_limpieza', authController.isAuthenticated, authController.authorize(['limpieza']), maintenanceController.renderPage)
router.get('/api/limpieza/tareas', authController.isAuthenticated, authController.authorize(['limpieza']), maintenanceController.getTasks)
router.post('/api/limpieza/tareas/:type/:id/iniciar', authController.isAuthenticated, authController.authorize(['limpieza']), maintenanceController.startMaintenance)
router.post('/api/limpieza/tareas/:type/:id/finalizar', authController.isAuthenticated, authController.authorize(['limpieza']), maintenanceController.finishMaintenance)

// vista de cocina
router.get('/cocina', authController.isAuthenticated, authController.authorize(['cocina']), (req, res) => {
    res.render('cosina', { user: req.user })
})
router.get('/recepcion', authController.isAuthenticated, authController.authorize(['expeditor']), orderController.renderReception)

// envio del formulario de registro
router.post('/register', authController.isAuthenticated, authController.authorize(['admin']), authController.register)
// Procesamiento de las credenciales de inicio de sesion
router.post('/login', authController.login)
// Cierre de sesion
router.get('/logout', authController.logout)

module.exports= router
