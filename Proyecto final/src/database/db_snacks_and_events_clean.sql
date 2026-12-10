-- Schema final limpio: solo definiciones CREATE TABLE
-- Sin INSERT, UPDATE, ALTER, vistas, procedimientos almacenados ni triggers.


CREATE TABLE IF NOT EXISTS usuarios (
  id INT NOT NULL AUTO_INCREMENT,
  name VARCHAR(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  email VARCHAR(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  password VARCHAR(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  role VARCHAR(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'cajero',
  status VARCHAR(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  last_activity DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS salones_eventos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  capacity INT NOT NULL,
  size_category ENUM('chico','mediano','grande') NOT NULL,
  base_price DECIMAL(10,2) NOT NULL DEFAULT 0,
  image_url VARCHAR(500),
  active BOOLEAN NOT NULL DEFAULT TRUE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS amenidades_salones (
  room_id INT NOT NULL,
  amenity VARCHAR(255) NOT NULL,
  PRIMARY KEY (room_id,amenity),
  FOREIGN KEY (room_id) REFERENCES salones_eventos(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS alimentos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(255),
  price DECIMAL(10,2) NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS reservas_eventos (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  reservation_code VARCHAR(30) NOT NULL UNIQUE,
  room_id INT NOT NULL,
  cashier_id INT NOT NULL,
  client_name VARCHAR(120) NOT NULL,
  client_phone VARCHAR(30) NOT NULL,
  event_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  modality ENUM('space','complete') NOT NULL,
  event_audience ENUM('children','adults','mixed') NOT NULL DEFAULT 'mixed',
  child_supervisor_name VARCHAR(120) DEFAULT NULL,
  terms_acceptance TEXT NULL,
  base_cost DECIMAL(10,2) NOT NULL,
  status ENUM('reserved','confirmed','cancelled') NOT NULL DEFAULT 'reserved',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (room_id) REFERENCES salones_eventos(id),
  FOREIGN KEY (cashier_id) REFERENCES usuarios(id),
  INDEX idx_reservation_schedule (room_id,event_date,status,start_time,end_time)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS alimentos_reservas_eventos (
  reservation_id BIGINT NOT NULL,
  food_id INT NOT NULL,
  quantity INT NOT NULL DEFAULT 1,
  unit_price DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (reservation_id, food_id),
  FOREIGN KEY (reservation_id) REFERENCES reservas_eventos(id) ON DELETE CASCADE,
  FOREIGN KEY (food_id) REFERENCES alimentos(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS modelos_brincolines (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  description TEXT NOT NULL,
  width_m DECIMAL(7,2) NOT NULL,
  length_m DECIMAL(7,2) NOT NULL,
  height_m DECIMAL(7,2) NOT NULL,
  required_space_width_m DECIMAL(7,2) NOT NULL,
  required_space_length_m DECIMAL(7,2) NOT NULL,
  motor_count INT UNSIGNED NOT NULL,
  connections_per_motor INT UNSIGNED NOT NULL,
  terrain_requirements TEXT NOT NULL,
  additional_requirements TEXT,
  daily_price DECIMAL(10,2) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_inflatable_models_active (active,name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS imagenes_modelos_brincolines (
  model_id INT NOT NULL,
  image_order INT UNSIGNED NOT NULL,
  image_url TEXT NOT NULL,
  PRIMARY KEY (model_id,image_order),
  FOREIGN KEY (model_id) REFERENCES modelos_brincolines(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS unidades_brincolines (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  model_id INT NOT NULL,
  asset_code VARCHAR(80) NOT NULL,
  status ENUM('available','rented','inspection') NOT NULL DEFAULT 'available',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_inflatable_asset_code (asset_code),
  INDEX idx_inflatable_units_model_status (model_id,status),
  FOREIGN KEY (model_id) REFERENCES modelos_brincolines(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS reservas_brincolines (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  reservation_code VARCHAR(40) NOT NULL UNIQUE,
  model_id INT NOT NULL,
  created_by INT NOT NULL,
  customer_name VARCHAR(120) NOT NULL,
  customer_phone VARCHAR(30) NOT NULL,
  terms_acceptance TEXT NULL,
  rental_date DATE NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  unit_price DECIMAL(10,2) NOT NULL,
  status ENUM('reserved','confirmed','completed','cancelled') NOT NULL DEFAULT 'reserved',
  cancelled_by INT DEFAULT NULL,
  cancelled_at DATETIME DEFAULT NULL,
  cancellation_reason VARCHAR(500) DEFAULT NULL,
  cancellation_override BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_inflatable_reservation_date (model_id,rental_date,status),
  INDEX idx_inflatable_reservation_creator (created_by,status),
  FOREIGN KEY (model_id) REFERENCES modelos_brincolines(id),
  FOREIGN KEY (created_by) REFERENCES usuarios(id),
  FOREIGN KEY (cancelled_by) REFERENCES usuarios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS unidades_reservas_brincolines (
  reservation_id BIGINT NOT NULL,
  unit_id BIGINT NOT NULL,
  PRIMARY KEY (reservation_id,unit_id),
  FOREIGN KEY (reservation_id) REFERENCES reservas_brincolines(id),
  FOREIGN KEY (unit_id) REFERENCES unidades_brincolines(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS brincolines_reservas_eventos (
  event_reservation_id BIGINT NOT NULL PRIMARY KEY,
  inflatable_reservation_id BIGINT NOT NULL UNIQUE,
  FOREIGN KEY (event_reservation_id) REFERENCES reservas_eventos(id),
  FOREIGN KEY (inflatable_reservation_id) REFERENCES reservas_brincolines(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS historial_unidades_brincolines (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  unit_id BIGINT NOT NULL,
  reservation_id BIGINT DEFAULT NULL,
  previous_status ENUM('available','rented','inspection') NOT NULL,
  new_status ENUM('available','rented','inspection') NOT NULL,
  changed_by INT NOT NULL,
  reason VARCHAR(500) DEFAULT NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_inflatable_unit_events_unit_time (unit_id,changed_at),
  FOREIGN KEY (unit_id) REFERENCES unidades_brincolines(id),
  FOREIGN KEY (reservation_id) REFERENCES reservas_brincolines(id),
  FOREIGN KEY (changed_by) REFERENCES usuarios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS configuracion_rentas (
  setting_key VARCHAR(80) PRIMARY KEY,
  setting_value VARCHAR(255) NOT NULL,
  updated_by INT DEFAULT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (updated_by) REFERENCES usuarios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS pagos_reservas_eventos (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  reservation_id BIGINT NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  concept ENUM('anticipo','liquidacion') NOT NULL,
  payment_method ENUM('efectivo','tarjeta','transferencia') NOT NULL,
  paid_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  registered_by INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_reservation_payments_reservation (reservation_id,paid_at,id),
  FOREIGN KEY (reservation_id) REFERENCES reservas_eventos(id),
  FOREIGN KEY (registered_by) REFERENCES usuarios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS garantias_reservas_eventos (
  reservation_id BIGINT PRIMARY KEY,
  expected_amount DECIMAL(10,2) NOT NULL,
  paid_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  payment_method ENUM('efectivo','tarjeta','transferencia') DEFAULT NULL,
  paid_at DATETIME DEFAULT NULL,
  recorded_by INT DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (reservation_id) REFERENCES reservas_eventos(id),
  FOREIGN KEY (recorded_by) REFERENCES usuarios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS incidencias_garantias_eventos (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  reservation_id BIGINT NOT NULL,
  category ENUM('mobiliario','brincolin','limpieza_extraordinaria','otro') NOT NULL,
  description VARCHAR(500) NOT NULL,
  retained_amount DECIMAL(10,2) NOT NULL,
  recorded_by INT NOT NULL,
  recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_guarantee_incidents_reservation (reservation_id,recorded_at,id),
  FOREIGN KEY (reservation_id) REFERENCES reservas_eventos(id),
  FOREIGN KEY (recorded_by) REFERENCES usuarios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS devoluciones_garantias_eventos (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  reservation_id BIGINT NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  payment_method ENUM('efectivo','tarjeta','transferencia') NOT NULL,
  returned_by INT NOT NULL,
  returned_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_guarantee_refunds_reservation (reservation_id,returned_at,id),
  FOREIGN KEY (reservation_id) REFERENCES reservas_eventos(id),
  FOREIGN KEY (returned_by) REFERENCES usuarios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS ajustes_costos_reservas_eventos (
  reservation_id BIGINT PRIMARY KEY,
  description VARCHAR(120) NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  FOREIGN KEY (reservation_id) REFERENCES reservas_eventos(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS pagos_reservas_brincolines (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  reservation_id BIGINT NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  concept ENUM('anticipo','liquidacion') NOT NULL,
  payment_method ENUM('efectivo','tarjeta','transferencia') NOT NULL,
  paid_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  registered_by INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_inflatable_payments_reservation (reservation_id,paid_at,id),
  FOREIGN KEY (reservation_id) REFERENCES reservas_brincolines(id),
  FOREIGN KEY (registered_by) REFERENCES usuarios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS garantias_reservas_brincolines (
  reservation_id BIGINT PRIMARY KEY,
  expected_amount DECIMAL(10,2) NOT NULL,
  paid_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  payment_method ENUM('efectivo','tarjeta','transferencia') DEFAULT NULL,
  paid_at DATETIME DEFAULT NULL,
  recorded_by INT DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (reservation_id) REFERENCES reservas_brincolines(id),
  FOREIGN KEY (recorded_by) REFERENCES usuarios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS incidencias_garantias_brincolines (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  reservation_id BIGINT NOT NULL,
  category ENUM('mobiliario','brincolin','limpieza_extraordinaria','otro') NOT NULL,
  description VARCHAR(500) NOT NULL,
  retained_amount DECIMAL(10,2) NOT NULL,
  recorded_by INT NOT NULL,
  recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_inflatable_incidents_reservation (reservation_id,recorded_at,id),
  FOREIGN KEY (reservation_id) REFERENCES reservas_brincolines(id),
  FOREIGN KEY (recorded_by) REFERENCES usuarios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS devoluciones_garantias_brincolines (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  reservation_id BIGINT NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  payment_method ENUM('efectivo','tarjeta','transferencia') NOT NULL,
  returned_by INT NOT NULL,
  returned_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_inflatable_refunds_reservation (reservation_id,returned_at,id),
  FOREIGN KEY (reservation_id) REFERENCES reservas_brincolines(id),
  FOREIGN KEY (returned_by) REFERENCES usuarios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tareas_mantenimiento_salones (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  reservation_id BIGINT NOT NULL UNIQUE,
  room_id INT NOT NULL,
  status ENUM('pending','in_progress','completed') NOT NULL DEFAULT 'pending',
  note TEXT,
  started_by INT DEFAULT NULL,
  started_at DATETIME DEFAULT NULL,
  finished_by INT DEFAULT NULL,
  finished_at DATETIME DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_room_maintenance_status (status,room_id),
  FOREIGN KEY (reservation_id) REFERENCES reservas_eventos(id),
  FOREIGN KEY (room_id) REFERENCES salones_eventos(id),
  FOREIGN KEY (started_by) REFERENCES usuarios(id),
  FOREIGN KEY (finished_by) REFERENCES usuarios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tareas_mantenimiento_brincolines (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  reservation_id BIGINT NOT NULL,
  unit_id BIGINT NOT NULL,
  status ENUM('pending','in_progress','completed') NOT NULL DEFAULT 'pending',
  note TEXT,
  started_by INT DEFAULT NULL,
  started_at DATETIME DEFAULT NULL,
  finished_by INT DEFAULT NULL,
  finished_at DATETIME DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_inflatable_maintenance_task (reservation_id,unit_id),
  INDEX idx_inflatable_maintenance_status (status,unit_id),
  FOREIGN KEY (reservation_id) REFERENCES reservas_brincolines(id),
  FOREIGN KEY (unit_id) REFERENCES unidades_brincolines(id),
  FOREIGN KEY (started_by) REFERENCES usuarios(id),
  FOREIGN KEY (finished_by) REFERENCES usuarios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS categorias_productos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(50) NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS productos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(255),
  category_id INT NOT NULL,
  price DECIMAL(10,2) NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  requires_preparation BOOLEAN NOT NULL DEFAULT TRUE,
  FOREIGN KEY (category_id) REFERENCES categorias_productos(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS ingredientes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  stock_quantity DECIMAL(10,3) NOT NULL DEFAULT 0,
  unit VARCHAR(20) NOT NULL DEFAULT 'pieza',
  minimum_stock DECIMAL(10,3) NOT NULL DEFAULT 0
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS ingredientes_productos (
  product_id INT NOT NULL,
  ingredient_id INT NOT NULL,
  removable BOOLEAN NULL DEFAULT NULL,
  PRIMARY KEY (product_id, ingredient_id),
  FOREIGN KEY (product_id) REFERENCES productos(id) ON DELETE CASCADE,
  FOREIGN KEY (ingredient_id) REFERENCES ingredientes(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS adicionales (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  price DECIMAL(10,2) NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS adicionales_productos (
  product_id INT NOT NULL,
  modifier_id INT NOT NULL,
  PRIMARY KEY (product_id, modifier_id),
  FOREIGN KEY (product_id) REFERENCES productos(id) ON DELETE CASCADE,
  FOREIGN KEY (modifier_id) REFERENCES adicionales(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS ordenes (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  order_code VARCHAR(30) NOT NULL UNIQUE,
  cashier_id INT NOT NULL,
  table_number INT NOT NULL,
  customer_name VARCHAR(120) NOT NULL,
  payment_method ENUM('efectivo','tarjeta','transferencia') NOT NULL,
  amount_paid DECIMAL(10,2) NOT NULL,
  status ENUM('paid','cancelled') NOT NULL DEFAULT 'paid',
  paid_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fulfillment_status ENUM(
    'En espera',
    'En preparación',
    'Listo para entregar',
    'Entregado',
    'No entregado'
  ) NOT NULL DEFAULT 'En espera',
  ready_at DATETIME NULL,
  FOREIGN KEY (cashier_id) REFERENCES usuarios(id),
  INDEX idx_pos_orders_table_customer (table_number, customer_name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS historial_ordenes (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  order_id BIGINT NOT NULL,
  event_type VARCHAR(30) NOT NULL,
  message VARCHAR(255) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES ordenes(id) ON DELETE CASCADE,
  UNIQUE KEY uq_pos_order_event_type (order_id, event_type)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS detalles_ordenes (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  order_id BIGINT NOT NULL,
  product_id INT NOT NULL,
  quantity INT NOT NULL DEFAULT 1,
  unit_price DECIMAL(10,2) NOT NULL,
  customer_notes VARCHAR(500) NULL,
  requires_preparation BOOLEAN NOT NULL DEFAULT TRUE,
  item_status ENUM(
    'En espera',
    'Listo para entregar',
    'Entregado'
  ) NOT NULL DEFAULT 'En espera',
  product_name VARCHAR(120) NULL,
  FOREIGN KEY (order_id) REFERENCES ordenes(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES productos(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS ingredientes_excluidos_orden (
  order_item_id BIGINT NOT NULL,
  ingredient_id INT NOT NULL,
  ingredient_name VARCHAR(120) NOT NULL,
  PRIMARY KEY (order_item_id, ingredient_id),
  FOREIGN KEY (order_item_id) REFERENCES detalles_ordenes(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS adicionales_detalles_orden (
  order_item_id BIGINT NOT NULL,
  modifier_id INT NOT NULL,
  modifier_name VARCHAR(120) NOT NULL,
  unit_price DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (order_item_id, modifier_id),
  FOREIGN KEY (order_item_id) REFERENCES detalles_ordenes(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS consumos_inventario_ordenes (
  order_id BIGINT NOT NULL,
  ingredient_id INT NOT NULL,
  quantity DECIMAL(10,3) NOT NULL,
  PRIMARY KEY (order_id, ingredient_id),
  FOREIGN KEY (order_id) REFERENCES ordenes(id) ON DELETE CASCADE,
  FOREIGN KEY (ingredient_id) REFERENCES ingredientes(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS ajustes_totales_ordenes (
  order_id BIGINT PRIMARY KEY,
  amount DECIMAL(10,2) NOT NULL,
  FOREIGN KEY (order_id) REFERENCES ordenes(id) ON DELETE CASCADE
) ENGINE=InnoDB;
