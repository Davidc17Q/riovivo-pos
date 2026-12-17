-- Clientes identificados por su celular (ventas por persona).
CREATE TABLE "Cliente" (
    "id" SERIAL NOT NULL,
    "celular" TEXT NOT NULL,
    "nombre" TEXT,
    "creadoEn" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Cliente_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Cliente_celular_key" ON "Cliente"("celular");

ALTER TABLE "Venta" ADD COLUMN "clienteId" INTEGER;
ALTER TABLE "Cuenta" ADD COLUMN "clienteId" INTEGER;
CREATE INDEX "Venta_clienteId_idx" ON "Venta"("clienteId");
ALTER TABLE "Venta" ADD CONSTRAINT "Venta_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Cuenta" ADD CONSTRAINT "Cuenta_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE SET NULL ON UPDATE CASCADE;
