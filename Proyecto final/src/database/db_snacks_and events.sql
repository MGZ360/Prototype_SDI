-- Esquema consolidado actual de las tablas de la aplicacion.
-- Incluye las definiciones finales, migraciones de columnas faltantes,
-- vistas derivadas y datos iniciales idempotentes.
-- Incluye las vistas que exponen importes derivados sin almacenarlos duplicados.
-- Amenidades e imagenes son relaciones de detalle; las categorias usan claves foraneas.
-- Los precios unitarios y garantias permanecen como datos historicos de cada transaccion.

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

-- Legacy column migrations. Duplicate-column errors are ignored by db.js.
ALTER TABLE reservas_eventos ADD COLUMN event_audience ENUM('children','adults','mixed') NOT NULL DEFAULT 'mixed';

ALTER TABLE reservas_eventos ADD COLUMN child_supervisor_name VARCHAR(120) DEFAULT NULL;

ALTER TABLE reservas_eventos ADD COLUMN terms_acceptance TEXT NULL;

ALTER TABLE reservas_brincolines ADD COLUMN terms_acceptance TEXT NULL;

ALTER TABLE ingredientes
  ADD COLUMN stock_quantity DECIMAL(10,3) NOT NULL DEFAULT 0;

ALTER TABLE ingredientes
  ADD COLUMN unit VARCHAR(20) NOT NULL DEFAULT 'pieza';

ALTER TABLE ingredientes
  ADD COLUMN minimum_stock DECIMAL(10,3) NOT NULL DEFAULT 0;

ALTER TABLE ingredientes_productos
  MODIFY COLUMN removable BOOLEAN NULL DEFAULT NULL;

ALTER TABLE productos
  ADD COLUMN category_id INT NULL;

ALTER TABLE productos
  ADD COLUMN requires_preparation BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE ordenes
  ADD COLUMN fulfillment_status ENUM(
    'En espera',
    'En preparación',
    'Listo para entregar',
    'Entregado',
    'No entregado'
  ) NOT NULL DEFAULT 'En espera';

ALTER TABLE ordenes ADD COLUMN ready_at DATETIME NULL;

ALTER TABLE detalles_ordenes
  ADD COLUMN customer_notes VARCHAR(500) NULL;

ALTER TABLE detalles_ordenes
  ADD COLUMN requires_preparation BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE detalles_ordenes
  ADD COLUMN item_status ENUM(
    'En espera',
    'Listo para entregar',
    'Entregado'
  ) NOT NULL DEFAULT 'En espera';

ALTER TABLE detalles_ordenes
  ADD COLUMN product_name VARCHAR(120) NULL;

CREATE OR REPLACE VIEW vista_costos_reservas_eventos AS
SELECT r.id AS reservation_id,
  r.base_cost,
  COALESCE(food_totals.food_cost,0) AS food_cost,
  COALESCE(inflatable_totals.inflatable_cost,0) AS inflatable_cost,
  COALESCE(adjustments.amount,0) AS adjustment_amount,
  r.base_cost + COALESCE(food_totals.food_cost,0) +
    COALESCE(inflatable_totals.inflatable_cost,0) + COALESCE(adjustments.amount,0) AS total_cost
FROM reservas_eventos r
LEFT JOIN (
  SELECT reservation_id,SUM(quantity * unit_price) AS food_cost
  FROM alimentos_reservas_eventos GROUP BY reservation_id
) food_totals ON food_totals.reservation_id=r.id
LEFT JOIN (
  SELECT link.event_reservation_id AS reservation_id,
    SUM(CASE WHEN reservation.status='cancelled' THEN 0
      ELSE reservation.quantity * reservation.unit_price END) AS inflatable_cost
  FROM brincolines_reservas_eventos link
  JOIN reservas_brincolines reservation ON reservation.id=link.inflatable_reservation_id
  GROUP BY link.event_reservation_id
) inflatable_totals ON inflatable_totals.reservation_id=r.id
LEFT JOIN ajustes_costos_reservas_eventos adjustments ON adjustments.reservation_id=r.id;

CREATE OR REPLACE VIEW vista_costos_reservas_brincolines AS
SELECT id AS reservation_id,quantity * unit_price AS total_price
FROM reservas_brincolines;

CREATE OR REPLACE VIEW vista_totales_ordenes AS
SELECT o.id AS order_id,
  COALESCE(SUM(items.quantity * items.unit_price),0) + COALESCE(adjustments.amount,0) AS total
FROM ordenes o
LEFT JOIN detalles_ordenes items ON items.order_id=o.id
LEFT JOIN ajustes_totales_ordenes adjustments ON adjustments.order_id=o.id
GROUP BY o.id,adjustments.amount;

-- DATA_SEEDS
INSERT INTO configuracion_rentas (setting_key,setting_value)
VALUES ('reservation_guarantee_percent','50')
ON DUPLICATE KEY UPDATE setting_key=VALUES(setting_key);

INSERT INTO tareas_mantenimiento_brincolines (reservation_id,unit_id)
SELECT assignments.reservation_id,assignments.unit_id
FROM unidades_reservas_brincolines assignments
JOIN unidades_brincolines units ON units.id=assignments.unit_id AND units.status='inspection'
JOIN reservas_brincolines reservations ON reservations.id=assignments.reservation_id AND reservations.status='completed'
WHERE assignments.reservation_id=(
  SELECT MAX(latest.reservation_id) FROM unidades_reservas_brincolines latest
  WHERE latest.unit_id=assignments.unit_id
)
ON DUPLICATE KEY UPDATE reservation_id=VALUES(reservation_id);

INSERT INTO modelos_brincolines
  (name,description,width_m,length_m,height_m,required_space_width_m,required_space_length_m,motor_count,connections_per_motor,terrain_requirements,additional_requirements,daily_price)
SELECT 'Castillo Arcoíris','Brincolín clásico con área de salto abierta para eventos familiares.',5.00,6.00,4.00,6.00,7.00,1,1,
  'Instalar sobre superficie nivelada, libre de piedras grandes y obstáculos.',
  'Mantener despejada el área de acceso.',
  1600.00
WHERE NOT EXISTS (SELECT 1 FROM modelos_brincolines WHERE name='Castillo Arcoíris');

INSERT INTO modelos_brincolines
  (name,description,width_m,length_m,height_m,required_space_width_m,required_space_length_m,motor_count,connections_per_motor,terrain_requirements,additional_requirements,daily_price)
SELECT 'Selva Aventura','Modelo inflable amplio con diseño de aventura y zona de salto.',6.50,7.00,4.80,8.00,9.00,2,2,
  'Instalar sobre superficie nivelada, libre de piedras grandes y obstáculos.',
  'Verificar que el área de anclaje quede despejada.',
  2600.00
WHERE NOT EXISTS (SELECT 1 FROM modelos_brincolines WHERE name='Selva Aventura');

INSERT INTO modelos_brincolines
  (name,description,width_m,length_m,height_m,required_space_width_m,required_space_length_m,motor_count,connections_per_motor,terrain_requirements,additional_requirements,daily_price)
SELECT 'Perrito Dálmata','Brincolín temático para niñas y niños, con paredes laterales inflables.',4.50,5.00,3.50,6.00,6.50,1,1,
  'Instalar sobre superficie nivelada, libre de piedras grandes y obstáculos.',
  NULL,
  1800.00
WHERE NOT EXISTS (SELECT 1 FROM modelos_brincolines WHERE name='Perrito Dálmata');

INSERT INTO unidades_brincolines (model_id,asset_code)
SELECT id,'BRI-MUESTRA-001' FROM modelos_brincolines
WHERE name='Castillo Arcoíris'
  AND NOT EXISTS (SELECT 1 FROM unidades_brincolines WHERE asset_code='BRI-MUESTRA-001');

INSERT INTO unidades_brincolines (model_id,asset_code)
SELECT id,'BRI-MUESTRA-002' FROM modelos_brincolines
WHERE name='Selva Aventura'
  AND NOT EXISTS (SELECT 1 FROM unidades_brincolines WHERE asset_code='BRI-MUESTRA-002');

INSERT INTO unidades_brincolines (model_id,asset_code)
SELECT id,'BRI-MUESTRA-003' FROM modelos_brincolines
WHERE name='Perrito Dálmata'
  AND NOT EXISTS (SELECT 1 FROM unidades_brincolines WHERE asset_code='BRI-MUESTRA-003');

INSERT INTO configuracion_rentas (setting_key,setting_value)
VALUES ('inflatable_cancellation_lead_hours','24')
ON DUPLICATE KEY UPDATE setting_key=VALUES(setting_key);

INSERT INTO salones_eventos (name,capacity,size_category,base_price,image_url)
SELECT 'Jardín Primavera',40,'chico',2800,'https://images.unsplash.com/photo-1519167758481-83f550bb49b3?auto=format&fit=crop&w=800&q=80'
WHERE NOT EXISTS (SELECT 1 FROM salones_eventos WHERE name='Jardín Primavera');

INSERT INTO salones_eventos (name,capacity,size_category,base_price,image_url)
SELECT 'Salón Terracota',110,'mediano',5200,'https://images.unsplash.com/photo-1507504031003-b417219a0fde?auto=format&fit=crop&w=800&q=80'
WHERE NOT EXISTS (SELECT 1 FROM salones_eventos WHERE name='Salón Terracota');

INSERT INTO salones_eventos (name,capacity,size_category,base_price,image_url)
SELECT 'Gran Mirador',220,'grande',8600,'https://images.unsplash.com/photo-1464366400600-7168b8af9bc3?auto=format&fit=crop&w=800&q=80'
WHERE NOT EXISTS (SELECT 1 FROM salones_eventos WHERE name='Gran Mirador');

INSERT INTO salones_eventos (name,capacity,size_category,base_price,image_url)
SELECT 'Salón Imperial',180,'grande',7900,'https://images.unsplash.com/photo-1519225421980-715cb0215aed?auto=format&fit=crop&w=800&q=80'
WHERE NOT EXISTS (SELECT 1 FROM salones_eventos WHERE name='Salón Imperial');

INSERT INTO alimentos (name,description,price)
SELECT 'Paquete Fiesta','Antojitos, bebidas y postre',180 WHERE NOT EXISTS (SELECT 1 FROM alimentos WHERE name='Paquete Fiesta');

INSERT INTO alimentos (name,description,price)
SELECT 'Tacos y Antojitos','Selección variada de tacos y botanas',220 WHERE NOT EXISTS (SELECT 1 FROM alimentos WHERE name='Tacos y Antojitos');

INSERT INTO alimentos (name,description,price)
SELECT 'Banquete Ejecutivo','Menú completo estilo banquete',290 WHERE NOT EXISTS (SELECT 1 FROM alimentos WHERE name='Banquete Ejecutivo');

INSERT INTO alimentos (name,description,price)
SELECT 'Buffet Familiar','Buffet amplio para convivencias',340 WHERE NOT EXISTS (SELECT 1 FROM alimentos WHERE name='Buffet Familiar');

INSERT INTO categorias_productos (name) VALUES ('Platillos'), ('Bebidas')
ON DUPLICATE KEY UPDATE active=TRUE;

INSERT INTO productos (name, description, category_id, price)
SELECT 'Hamburguesa clásica', 'Hamburguesa de res con pan, carne y vegetales opcionales', c.id, 95.00
FROM categorias_productos c WHERE c.name='Platillos'
  AND NOT EXISTS (SELECT 1 FROM productos WHERE name='Hamburguesa clásica');

INSERT INTO productos (name, description, category_id, price)
SELECT 'Malteada de chocolate', 'Malteada preparada con leche y chocolate', c.id, 65.00
FROM categorias_productos c WHERE c.name='Bebidas'
  AND NOT EXISTS (SELECT 1 FROM productos WHERE name='Malteada de chocolate');

INSERT INTO productos (name, description, category_id, price)
SELECT 'Tacos dorados', 'Orden de tacos dorados con ingredientes opcionales', c.id, 80.00
FROM categorias_productos c WHERE c.name='Platillos'
  AND NOT EXISTS (SELECT 1 FROM productos WHERE name='Tacos dorados');

INSERT INTO productos (name, description, category_id, price)
SELECT 'Ensalada fresca', 'Ensalada con aderezos opcionales', c.id, 70.00
FROM categorias_productos c WHERE c.name='Platillos'
  AND NOT EXISTS (SELECT 1 FROM productos WHERE name='Ensalada fresca');

INSERT INTO productos (name, description, category_id, price)
SELECT 'Refresco embotellado', 'Bebida lista para entrega inmediata', c.id, 25.00
FROM categorias_productos c WHERE c.name='Bebidas'
  AND NOT EXISTS (SELECT 1 FROM productos WHERE name='Refresco embotellado');

UPDATE productos SET requires_preparation=FALSE WHERE name='Refresco embotellado';

INSERT INTO ingredientes (name) SELECT 'Carne' WHERE NOT EXISTS (SELECT 1 FROM ingredientes WHERE name='Carne');

INSERT INTO ingredientes (name) SELECT 'Pan' WHERE NOT EXISTS (SELECT 1 FROM ingredientes WHERE name='Pan');

INSERT INTO ingredientes (name) SELECT 'Lechuga' WHERE NOT EXISTS (SELECT 1 FROM ingredientes WHERE name='Lechuga');

INSERT INTO ingredientes (name) SELECT 'Tomate' WHERE NOT EXISTS (SELECT 1 FROM ingredientes WHERE name='Tomate');

INSERT INTO ingredientes (name) SELECT 'Aderezo' WHERE NOT EXISTS (SELECT 1 FROM ingredientes WHERE name='Aderezo');

INSERT INTO ingredientes (name) SELECT 'Leche' WHERE NOT EXISTS (SELECT 1 FROM ingredientes WHERE name='Leche');

INSERT INTO ingredientes (name) SELECT 'Chocolate' WHERE NOT EXISTS (SELECT 1 FROM ingredientes WHERE name='Chocolate');

INSERT INTO ingredientes (name) SELECT 'Crema batida' WHERE NOT EXISTS (SELECT 1 FROM ingredientes WHERE name='Crema batida');

UPDATE ingredientes SET stock_quantity=100, unit='pieza', minimum_stock=10
WHERE stock_quantity=0 AND name IN ('Carne','Pan','Lechuga','Tomate','Aderezo','Leche','Chocolate','Crema batida');

INSERT INTO ingredientes_productos (product_id, ingredient_id, removable)
SELECT p.id, i.id, 0 FROM productos p JOIN ingredientes i ON i.name='Carne' WHERE p.name='Hamburguesa clásica'
AND NOT EXISTS (SELECT 1 FROM ingredientes_productos WHERE product_id=p.id AND ingredient_id=i.id);

INSERT INTO ingredientes_productos (product_id, ingredient_id, removable)
SELECT p.id, i.id, 0 FROM productos p JOIN ingredientes i ON i.name='Pan' WHERE p.name='Hamburguesa clásica'
AND NOT EXISTS (SELECT 1 FROM ingredientes_productos WHERE product_id=p.id AND ingredient_id=i.id);

INSERT INTO ingredientes_productos (product_id, ingredient_id, removable)
SELECT p.id, i.id, 1 FROM productos p JOIN ingredientes i ON i.name IN ('Lechuga','Tomate','Aderezo') WHERE p.name='Hamburguesa clásica'
AND NOT EXISTS (SELECT 1 FROM ingredientes_productos WHERE product_id=p.id AND ingredient_id=i.id);

INSERT INTO ingredientes_productos (product_id, ingredient_id, removable)
SELECT p.id, i.id, 0 FROM productos p JOIN ingredientes i ON i.name IN ('Leche','Chocolate') WHERE p.name='Malteada de chocolate'
AND NOT EXISTS (SELECT 1 FROM ingredientes_productos WHERE product_id=p.id AND ingredient_id=i.id);

INSERT INTO ingredientes_productos (product_id, ingredient_id, removable)
SELECT p.id, i.id, 1 FROM productos p JOIN ingredientes i ON i.name='Crema batida' WHERE p.name='Malteada de chocolate'
AND NOT EXISTS (SELECT 1 FROM ingredientes_productos WHERE product_id=p.id AND ingredient_id=i.id);

INSERT INTO ingredientes_productos (product_id, ingredient_id, removable)
SELECT p.id, i.id, 1 FROM productos p JOIN ingredientes i ON i.name IN ('Lechuga','Aderezo','Crema batida','Tomate') WHERE p.name='Ensalada fresca'
AND NOT EXISTS (SELECT 1 FROM ingredientes_productos WHERE product_id=p.id AND ingredient_id=i.id);

INSERT INTO adicionales (name, price) SELECT 'Porción doble', 35.00 WHERE NOT EXISTS (SELECT 1 FROM adicionales WHERE name='Porción doble');

INSERT INTO adicionales (name, price) SELECT 'Queso extra', 18.00 WHERE NOT EXISTS (SELECT 1 FROM adicionales WHERE name='Queso extra');

INSERT INTO adicionales (name, price) SELECT 'Tocino extra', 22.00 WHERE NOT EXISTS (SELECT 1 FROM adicionales WHERE name='Tocino extra');

INSERT INTO adicionales (name, price) SELECT 'Crema batida extra', 15.00 WHERE NOT EXISTS (SELECT 1 FROM adicionales WHERE name='Crema batida extra');

INSERT INTO adicionales_productos (product_id, modifier_id)
SELECT p.id, m.id FROM productos p JOIN adicionales m ON m.name IN ('Porción doble','Queso extra','Tocino extra') WHERE p.name='Hamburguesa clásica'
AND NOT EXISTS (SELECT 1 FROM adicionales_productos WHERE product_id=p.id AND modifier_id=m.id);

INSERT INTO adicionales_productos (product_id, modifier_id)
SELECT p.id, m.id FROM productos p JOIN adicionales m ON m.name='Crema batida extra' WHERE p.name='Malteada de chocolate'
AND NOT EXISTS (SELECT 1 FROM adicionales_productos WHERE product_id=p.id AND modifier_id=m.id);

INSERT INTO adicionales_productos (product_id, modifier_id)
SELECT p.id, m.id FROM productos p JOIN adicionales m ON m.name IN ('Queso extra','Porción doble') WHERE p.name='Tacos dorados'
AND NOT EXISTS (SELECT 1 FROM adicionales_productos WHERE product_id=p.id AND modifier_id=m.id);
