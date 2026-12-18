-- Reserva: cuenta que se abre antes de que la persona llegue (para recibir el abono del 50 %).
ALTER TABLE "Cuenta" ADD COLUMN "reservaDia" DATE;
ALTER TABLE "Cuenta" ADD COLUMN "reservaNota" TEXT;
ALTER TABLE "Cuenta" ADD COLUMN "llegadaEn" TIMESTAMPTZ(3);
