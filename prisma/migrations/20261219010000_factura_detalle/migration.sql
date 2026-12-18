-- Facturas de gasto con NIT, subtotal, IVA y detalle producto por producto (todo opcional:
-- las facturas registradas solo con el total siguen igual).
-- AlterTable
ALTER TABLE "Gasto" ADD COLUMN     "iva" INTEGER,
ADD COLUMN     "nit" TEXT,
ADD COLUMN     "subtotal" INTEGER;

-- CreateTable
CREATE TABLE "GastoLinea" (
    "id" SERIAL NOT NULL,
    "gastoId" INTEGER NOT NULL,
    "descripcion" TEXT NOT NULL,
    "productoId" INTEGER,
    "cantidad" DOUBLE PRECISION NOT NULL,
    "costoUnitario" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,

    CONSTRAINT "GastoLinea_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GastoLinea_gastoId_idx" ON "GastoLinea"("gastoId");

-- CreateIndex
CREATE INDEX "GastoLinea_productoId_idx" ON "GastoLinea"("productoId");

-- AddForeignKey
ALTER TABLE "GastoLinea" ADD CONSTRAINT "GastoLinea_gastoId_fkey" FOREIGN KEY ("gastoId") REFERENCES "Gasto"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GastoLinea" ADD CONSTRAINT "GastoLinea_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE SET NULL ON UPDATE CASCADE;

