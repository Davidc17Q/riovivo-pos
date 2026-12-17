-- Precio cambiado a mano en una venta o cuenta. Nulo = precio del catálogo.
ALTER TABLE "VentaItem" ADD COLUMN "precioNormal" INTEGER;
ALTER TABLE "CuentaItem" ADD COLUMN "precio" INTEGER;
