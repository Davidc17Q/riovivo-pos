-- Consumo de la cuenta al que va el abono (nulo = a la cuenta en general).
ALTER TABLE "Abono" ADD COLUMN "productoId" INTEGER;
ALTER TABLE "Abono" ADD CONSTRAINT "Abono_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE SET NULL ON UPDATE CASCADE;
