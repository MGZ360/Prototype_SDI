// Controlador de autenticacion, autorizacion y administracion de cuentas.
// Este archivo centraliza la logica para registrar usuarios, iniciar sesion,
// verificar tokens JWT, proteger rutas y cerrar sesiones dentro de la aplicacion.

// Importa la libreria para firmar y verificar tokens JWT.
const jwt = require('jsonwebtoken')
const { randomUUID } = require('crypto')

// Importa la libreria para cifrar contrasenas con hash seguro.
const bcryptjs = require('bcryptjs')

// Importa la conexion a la base de datos para consultar y actualizar usuarios.
const conexion = require('../database/db')

// Importa promisify para convertir funciones de callback en promesas.
const { promisify } = require('util')

// Define el tiempo de vida del JWT en minutos; si no viene configurado en el entorno,
// usa 15 minutos por defecto para cerrar sesiones automaticamente.
const JWT_TIMEOUT_MINUTES = Number(process.env.JWT_TIMEOUT_MINUTES || 15)

// Define la maxima inactividad permitida antes de cerrar la sesion; si no hay valor,
// se usa 15 minutos por defecto para expulsar usuarios inactivos.
const SESSION_TIMEOUT_MINUTES = Number(process.env.SESSION_TIMEOUT_MINUTES || 15)

// Renderiza una vista de autenticacion con valores predeterminados para alertas.
// Esta funcion ayuda a mostrar mensajes informativos o de error en formularios.
const renderAuthView = (res, view, data = {}) => {
    // Responde con la vista indicada y asigna un estado base para las alertas.
    return res.render(view, {
        // Oculta alertas por defecto hasta que el controlador decida mostrar una.
        alert: false,
        // Titulo de la alerta; vacio por defecto.
        alertTitle: '',
        // Mensaje principal de la alerta; vacio por defecto.
        alertMessage: '',
        // Icono por defecto para mostrar en la alerta.
        alertIcon: 'info',
        // Indica si debe mostrarse el boton de confirmacion.
        showConfirmButton: false,
        // Controla si la alerta se cierra automaticamente con temporizador.
        timer: false,
        // Ruta para redireccion posterior si la vista la requiere.
        ruta: '',
        // Sobrescribe los valores por defecto con los datos que se envian desde la logica.
        ...data
    })
}

// Normaliza el nombre del rol y devuelve null si no corresponde a un rol reconocido.
// Convierte nombres como "Administrador" o "admin" a un valor interno del sistema.
const normalizeRole = (role) => {
    // Convierte el valor recibido a cadena, elimina espacios y lo deja en minusculas.
    const normalizedRole = String(role || '').trim().toLowerCase()

    // Acepta el rol de administrador en sus variantes mas comunes.
    if (normalizedRole === 'admin' || normalizedRole === 'administrador') return 'admin'

    // El rol de cajero se normaliza exactamente a "cajero".
    if (normalizedRole === 'cajero') return 'cajero'

    // El rol de cocina se normaliza exactamente a "cocina".
    if (normalizedRole === 'cocina') return 'cocina'

    if (normalizedRole === 'expeditor') return 'expeditor'

    if (normalizedRole === 'limpieza') return 'limpieza'

    // Si no es un rol valido, devuelve null para forzar una validacion posterior.
    return null
}

// Devuelve la ruta inicial del rol normalizado del usuario.
// Selecciona el panel al que debe entrar cada rol despues de iniciar sesion.
const getRoleRedirect = (role) => {
    // Primero normaliza el rol para asegurar una comparacion consistente.
    const normalizedRole = normalizeRole(role)

    // Admin entra al panel administrativo.
    if (normalizedRole === 'admin') return '/admin'

    // Cajero entra al panel de caja.
    if (normalizedRole === 'cajero') return '/cajero'

    // Cocina entra al panel de cocina.
    if (normalizedRole === 'cocina') return '/cocina'

    if (normalizedRole === 'expeditor') return '/recepcion'

    if (normalizedRole === 'limpieza') return '/seccion_limpieza'

    // Si el rol no es valido, redirige al login para evitar acceso indebido.
    return '/login'
}

// Genera un JWT con la identidad y el rol del usuario.
// Crea el token que identifica al usuario autenticado y conserva su rol.
const generateToken = (user) => {
    // Firma un payload con id, email y role usando el secreto del entorno.
    return jwt.sign(
        // Incluye la informacion minima necesaria para identificar al usuario.
        { id: user.id, email: user.email, role: user.role },
        // Usa la clave secreta configurada en el entorno para firmar el token.
        process.env.JWT_SECRETO,
        // Expira el token segun el tiempo definido por la configuracion.
        { expiresIn: `${JWT_TIMEOUT_MINUTES}m` }
    )
}

// Guarda el JWT en una cookie HTTP aislada para el perfil que inicia sesion.
// La ruta y el nombre propios permiten usar perfiles diferentes en distintas pestanas.
const setAuthCookie = (res, token, profileId) => {
    // Aisla la cookie por perfil y por el prefijo de ruta de su pestana.
    res.cookie(`jwt_${profileId}`, token, {
        // Marca la cookie como accesible solo desde el servidor y no por JavaScript.
        httpOnly: true,
        // Permite que la cookie se envie en navegacion de tipo Lax, evitando ataques basicos.
        sameSite: 'lax',
        // Define la duracion de la cookie en milisegundos segun el tiempo de sesion.
        maxAge: JWT_TIMEOUT_MINUTES * 60 * 1000,
        path: `/p/${profileId}`,
        // En local se pone como false para evitar conflictos con entornos sin HTTPS.
        secure: false
    })
}

// Actualiza la fecha de ultima actividad del usuario y rechaza la promesa si falla la consulta
const updateLastActivity = (userId) => {
    // Retorna una promesa para que pueda usarse con await en otros controladores.
    return new Promise((resolve, reject) => {
        // Ejecuta la actualizacion del campo last_activity para registrar la actividad reciente.
        conexion.query('UPDATE usuarios SET last_activity = NOW() WHERE id = ?', [userId], (error) => {
            // Si la consulta falla, rechaza la promesa para manejar el error desde el llamador.
            if (error) return reject(error)

            // Si la actualizacion se realiza bien, resuelve la promesa para continuar.
            resolve()
        })
    })
}

// Indica si transcurrio el tiempo maximo de inactividad configurado para la sesion.
// Compara la ultima actividad con el limite de inactividad configurado.
const isSessionExpired = (user) => {
    // Si no existe fecha de ultima actividad, considera que la sesion no ha expirado.
    if (!user.last_activity) return false

    // Convierte la fecha de la base de datos a un objeto Date para poder calcular el tiempo.
    const lastActivity = new Date(user.last_activity)

    // Calcula la diferencia en minutos entre ahora y la ultima actividad registrada.
    const differenceMinutes = (Date.now() - lastActivity.getTime()) / (60 * 1000)

    // Devuelve true si el tiempo transcurrido excede el limite permitido.
    return differenceMinutes > SESSION_TIMEOUT_MINUTES
}

// Valida e inserta un usuario nuevo, guarda su contrasena cifrada y muestra el resultado.
// Registra un usuario nuevo desde el panel administrativo.
exports.register = async (req, res) => {
    // Envuelve la logica en un bloque try/catch para capturar errores inesperados.
    try {
        // Lee el nombre, lo limpia de espacios y lo normaliza como texto.
        const name = String(req.body.name || '').trim()

        // Lee el correo, limpia espacios y lo convierte a minusculas para evitar duplicados por mayusculas.
        const email = String(req.body.email || '').trim().toLowerCase()

        // Lee la contrasena tal cual llega del formulario.
        const password = String(req.body.password || '')

        // Determina el rol enviado; si no llega ninguno, usa cajero como valor por defecto.
        const role = String(req.body.role || 'cajero')

        // Validacion de campos obligatorios: nombre, correo y contrasena deben existir.
        if (!name || !email || !password) {
            // Si falta alguno, renderiza la vista con una alerta de advertencia.
            return renderAuthView(res, 'register', {
                alert: true,
                alertTitle: 'Advertencia',
                alertMessage: 'Nombre, correo y contraseña son obligatorios.',
                alertIcon: 'info',
                showConfirmButton: true,
                timer: false,
                ruta: 'register'
            })
        }

        // Validacion del rol: solo admite los roles permitidos por la aplicacion.
        if (!['admin', 'cajero', 'cocina', 'expeditor', 'limpieza'].includes(role)) {
            // Si el valor no esta permitido, se rechaza el registro con una alerta.
            return renderAuthView(res, 'register', {
                alert: true,
                alertTitle: 'Rol inválido',
                alertMessage: 'El rol seleccionado no es válido.',
                alertIcon: 'error',
                showConfirmButton: true,
                timer: false,
                ruta: 'register'
            })
        }

        // Validacion de longitud de contrasena: exige minimo seis caracteres.
        if (password.length < 6) {
            // Si la contrasena es demasiado corta, se devuelve un error visual.
            return renderAuthView(res, 'register', {
                alert: true,
                alertTitle: 'Contraseña débil',
                alertMessage: 'La contraseña debe tener al menos 6 caracteres.',
                alertIcon: 'error',
                showConfirmButton: true,
                timer: false,
                ruta: 'register'
            })
        }

        // Hash de la contrasena para almacenar una version segura en la base de datos.
        const passHash = await bcryptjs.hash(password, 8)

        // Verificacion de existencia de correo antes de guardar el usuario.
        conexion.query('SELECT id FROM usuarios WHERE email = ? LIMIT 1', [email], async (error, results) => {
            // Si ocurre un error al consultar, registra el problema y muestra una alerta.
            if (error) {
                console.error(error)
                return renderAuthView(res, 'register', {
                    alert: true,
                    alertTitle: 'Error',
                    alertMessage: 'No se pudo validar el correo.',
                    alertIcon: 'error',
                    showConfirmButton: true,
                    timer: false,
                    ruta: 'register'
                })
            }

            // Si el correo ya existe, se bloquea el registro para evitar duplicados.
            if (results.length > 0) {
                return renderAuthView(res, 'register', {
                    alert: true,
                    alertTitle: 'Correo ya registrado',
                    alertMessage: 'Ya existe un usuario con ese correo.',
                    alertIcon: 'error',
                    showConfirmButton: true,
                    timer: false,
                    ruta: 'register'
                })
            }

            // Insercion del nuevo usuario en la base de datos con estado activo.
            conexion.query(
                // Guarda los datos del nuevo usuario y registra la fecha de actividad actual.
                'INSERT INTO usuarios (name, email, password, role, status, last_activity) VALUES (?, ?, ?, ?, ?, NOW())',
                // Pasa los valores del nuevo usuario en el mismo orden de la consulta SQL.
                [name, email, passHash, role, 'active'],
                // Maneja el resultado de la insercion y redirige al administrador.
                (insertError) => {
                    // Si la insercion falla, muestra un mensaje de error al usuario.
                    if (insertError) {
                        console.log(insertError)
                        return renderAuthView(res, 'register', {
                            alert: true,
                            alertTitle: 'Error',
                            alertMessage: 'No se pudo registrar el usuario.',
                            alertIcon: 'error',
                            showConfirmButton: true,
                            timer: false,
                            ruta: 'register'
                        })
                    }

                    // Si todo fue correcto, redirige a la vista administrativa con un parametro de exito.
                    return res.redirect('/admin?registered=1')
                }
            )
        })
    } catch (error) {
        // Cualquier error no controlado vuelve a la vista de registro para evitar bloqueos.
        console.error(error)
        return res.redirect('/register')
    }
}

// Cambia la contrasena de un usuario indicado por ID; esta destinado al uso administrativo.
// Permite al administrador cambiar la contrasena de una cuenta existente.
exports.changeUserPassword = async (req, res) => {
    // Extrae el ID del usuario desde los parametros de la ruta.
    const userId = Number(req.params.id)

    // Obtiene la nueva contrasena del cuerpo de la solicitud si llega como texto.
    const password = typeof req.body.password === 'string' ? req.body.password : ''

    // Valida que el ID sea un entero seguro y que la contrasena tenga la longitud minima.
    if (!Number.isSafeInteger(userId) || userId < 1 || password.length < 6) {
        // Si la validacion falla, redirige con un error de contrasena invalida.
        return res.redirect('/admin?passwordError=invalid')
    }

    try {
        // Genera el hash seguro de la nueva contrasena antes de almacenarla.
        const passwordHash = await bcryptjs.hash(password, 8)

        // Actualiza la contrasena del usuario en la base de datos usando el ID recibido.
        conexion.query('UPDATE usuarios SET password = ? WHERE id = ?', [passwordHash, userId], (error, result) => {
            // Si falla la actualizacion, responde con error interno.
            if (error) {
                console.error(error)
                return res.sendStatus(500)
            }

            // Si no existe ninguna fila modificada, significa que el usuario no fue encontrado.
            if (result.affectedRows === 0) {
                return res.redirect('/admin?passwordError=notfound')
            }

            // Si la operacion fue exitosa, vuelve al panel con una confirmacion de cambio.
            return res.redirect('/admin?passwordUpdated=1')
        })
    } catch (error) {
        // Cualquier excepcion de la encriptacion se maneja como error interno.
        console.error(error)
        return res.sendStatus(500)
    }
}

// Valida las credenciales y el estado de la cuenta, crea la sesion y redirige segun el rol.
// Valida credenciales, crea el JWT y redirige al panel correspondiente al rol.
exports.login = async (req, res) => {
    // Usa try/catch para controlar errores de validacion, base de datos o autenticacion.
    try {
        // Lee el nombre del usuario desde el cuerpo del formulario y lo limpia.
        const name = String(req.body.name || '').trim()

        // Lee la contrasena del formulario como texto.
        const password = String(req.body.password || '')

        // Verifica que nombre y contrasena se hayan enviado antes de consultar la base de datos.
        if (!name || !password) {
            return renderAuthView(res, 'login', {
                alert: true,
                alertTitle: 'Advertencia',
                alertMessage: 'Ingrese su nombre y contraseña.',
                alertIcon: 'info',
                showConfirmButton: true,
                timer: false,
                ruta: 'login'
            })
        }

        // Consulta a la base de datos para verificar el usuario por nombre exacto.
        conexion.query('SELECT * FROM usuarios WHERE name = ? LIMIT 1', [name], async (error, results) => {
            try {
                // Si ocurre un error en la consulta, informa al usuario y cancela la operacion.
                if (error) {
                    console.error(error)
                    return renderAuthView(res, 'login', {
                        alert: true,
                        alertTitle: 'Error',
                        alertMessage: 'No se pudo validar el usuario.',
                        alertIcon: 'error',
                        showConfirmButton: true,
                        timer: false,
                        ruta: 'login'
                    })
                }

                // Toma el primer usuario encontrado; si no existe, la autenticacion falla.
                const user = results[0]

                // Revisa que el usuario exista y que la contrasena cifrada coincida con la enviada.
                if (!user || !(await bcryptjs.compare(password, user.password))) {
                    return renderAuthView(res, 'login', {
                        alert: true,
                        alertTitle: 'Error',
                        alertMessage: 'Nombre y/o contraseña incorrectos.',
                        alertIcon: 'error',
                        showConfirmButton: true,
                        timer: false,
                        ruta: 'login'
                    })
                }

                // Verificacion del estado de la cuenta: solo usuarios activos pueden entrar.
                if (user.status !== 'active') {
                    return renderAuthView(res, 'login', {
                        alert: true,
                        alertTitle: 'Cuenta inactiva',
                        alertMessage: 'Su cuenta está inactiva. Contacte al administrador.',
                        alertIcon: 'error',
                        showConfirmButton: true,
                        timer: false,
                        ruta: 'login'
                    })
                }

                // Normalizacion del rol para garantizar que el sistema use un valor conocido.
                const role = normalizeRole(user.role)

                // Si el rol no es valido, se rechaza el acceso por seguridad.
                if (!role) {
                    return renderAuthView(res, 'login', {
                        alert: true,
                        alertTitle: 'Rol inválido',
                        alertMessage: 'La cuenta no tiene un rol válido. Contacte al administrador.',
                        alertIcon: 'error',
                        showConfirmButton: true,
                        timer: false,
                        ruta: 'login'
                    })
                }

                // Generacion del token JWT y establecimiento de la cookie de autenticacion.
                const profileId = randomUUID()
                const token = generateToken({ ...user, role })
                setAuthCookie(res, token, profileId)

                // Intenta actualizar la ultima actividad del usuario para registrar el inicio de sesion.
                try {
                    await updateLastActivity(user.id)
                } catch (updateError) {
                    console.error(updateError)
                }

                // Redirige al panel correspondiente segun el rol del usuario autenticado.
                return res.redirect(`/p/${profileId}${getRoleRedirect(role)}`)
            } catch (loginError) {
                // Cualquier error inesperado dentro de la consulta se muestra como error general.
                console.error(loginError)
                return renderAuthView(res, 'login', {
                    alert: true,
                    alertTitle: 'Error',
                    alertMessage: 'Ocurrió un error inesperado.',
                    alertIcon: 'error',
                    showConfirmButton: true,
                    timer: false,
                    ruta: 'login'
                })
            }
        })
    } catch (error) {
        // Si falla el bloque principal, registra el problema y muestra una alerta estandar.
        console.log(error)
        return renderAuthView(res, 'login', {
            alert: true,
            alertTitle: 'Error',
            alertMessage: 'Ocurrió un error inesperado.',
            alertIcon: 'error',
            showConfirmButton: true,
            timer: false,
            ruta: 'login'
        })
    }
}

// Middleware que valida el JWT, la cuenta y la expiracion por inactividad antes de continuar.
// Intercepta las solicitudes protegidas y verifica JWT, usuario activo, rol e inactividad.
exports.isAuthenticated = async (req, res, next) => {
    // Lee el token desde la cookie enviada por el navegador.
    const token = req.profileId
        ? req.cookies[`jwt_${req.profileId}`]
        : req.cookies.jwt

    // Si no hay token, obliga a iniciar sesion otra vez.
    if (!token) {
        return res.redirect('/login')
    }

    try {
        // Verifica que el token sea valido y autentico usando la clave secreta configurada.
        const decoded = await promisify(jwt.verify)(token, process.env.JWT_SECRETO)

        // Consulta a la base de datos para verificar que el usuario aun existe y esta activo.
        conexion.query('SELECT * FROM usuarios WHERE id = ? LIMIT 1', [decoded.id], async (error, results) => {
            // Si falla la consulta, redirige al login por seguridad.
            if (error) {
                console.log(error)
                return res.redirect('/login')
            }

            // Toma el usuario consultado; si no existe, se borra la sesion.
            const user = results[0]
            if (!user) {
                clearAuthCookie(res, req.profileId)
                return res.redirect('/login')
            }

            // Si la cuenta esta desactivada, se invalida la sesion y se redirige.
            if (user.status !== 'active') {
                clearAuthCookie(res, req.profileId)
                return res.redirect('/login?inactive=1')
            }

            // Normaliza el rol para validar que siga siendo uno reconocido.
            const role = normalizeRole(user.role)
            if (!role) {
                clearAuthCookie(res, req.profileId)
                return res.redirect('/login?role=invalid')
            }

            // Verifica si la sesion expiro por inactividad prolongada.
            if (isSessionExpired(user)) {
                clearAuthCookie(res, req.profileId)
                return res.redirect('/login?expired=1')
            }

            // Asigna el usuario autenticado a la peticion para que los controladores lo usen.
            req.user = { ...user, role }

            // Actualiza la ultima actividad del usuario antes de continuar con la solicitud.
            try {
                await updateLastActivity(user.id)
            } catch (updateError) {
                console.log(updateError)
            }

            // Continua con la siguiente funcion del middleware o controlador.
            return next()
        })
    } catch (error) {
        // Si el JWT esta vencido o corrupto, borra la cookie y redirige al login.
        console.log(error)
        clearAuthCookie(res, req.profileId)
        return res.redirect('/login?expired=1')
    }
}

// Crea un middleware que permite continuar solo a usuarios cuyo rol este en la lista indicada.
// Fabrica de middleware que permite el acceso unicamente a los roles indicados.
exports.authorize = (roles) => (req, res, next) => {
    // Si no existe un usuario autenticado, se fuerza el inicio de sesion.
    if (!req.user) {
        return res.redirect('/login')
    }

    // Si el rol del usuario no esta dentro de la lista autorizada, responde 403.
    if (!roles.includes(req.user.role)) {
        return res.sendStatus(403)
    }

    // Si el rol es valido, se permite continuar con la solicitud.
    return next()
}

// Elimina la cookie de autenticacion y redirige al formulario de inicio de sesion.
// Elimina la cookie de autenticacion y termina la sesion mostrada por el navegador.
const clearAuthCookie = (res, profileId) => {
    const cookieName = profileId ? `jwt_${profileId}` : 'jwt'
    const path = profileId ? `/p/${profileId}` : '/'
    res.clearCookie(cookieName, { path })
}

exports.logout = (req, res) => {
    // Borra la cookie de sesion para invalidar la autenticacion del navegador.
    clearAuthCookie(res, req.profileId)

    // Redirige al usuario a la pantalla de login y cierra su sesion actual.
    return res.redirect('/login')
}

// Exporta los metodos del controlador para que las rutas del sistema los usen.
module.exports = {
    // Registra un nuevo usuario desde el administrador.
    register: exports.register,
    // Permite cambiar la contrasena de un usuario existente.
    changeUserPassword: exports.changeUserPassword,
    // Inicia sesion con nombre y contrasena.
    login: exports.login,
    // Verifica autenticacion y sesion activa antes de permitir acceso a rutas protegidas.
    isAuthenticated: exports.isAuthenticated,
    // Valida permisos segun el rol del usuario.
    authorize: exports.authorize,
    // Cierra la sesion del usuario actual.
    logout: exports.logout
}
