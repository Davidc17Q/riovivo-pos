-- CreateEnum
CREATE TYPE "EstadoAbono" AS ENUM ('ACTIVO', 'ANULADO');

-- CreateEnum
CREATE TYPE "EstadoGasto" AS ENUM ('PENDIENTE', 'PAGADO', 'ANULADO');

-- AlterEnum
ALTER TYPE "MetodoPago" ADD VALUE 'ABONO';

-- AlterTable
ALTER TABLE "PedidoMesa" ADD COLUMN     "cliente" TEXT,
ALTER COLUMN "mesa" DROP NOT NULL;

-- AlterTable
ALTER TABLE "SesionCaja" ADD COLUMN     "abonosEfectivo" INTEGER,
ADD COLUMN     "abonosOtros" INTEGER,
ADD COLUMN     "gastosEfectivo" INTEGER;

-- AlterTable
ALTER TABLE "Usuario" ADD COLUMN     "puedeAbonar" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Abono" (
    "id" SERIAL NOT NULL,
    "creadoEn" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cuentaId" INTEGER NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "cajaId" INTEGER,
    "monto" INTEGER NOT NULL,
    "metodo" "MetodoPago" NOT NULL,
    "nota" TEXT,
    "estado" "EstadoAbono" NOT NULL DEFAULT 'ACTIVO',
    "anuladoEn" TIMESTAMPTZ(3),
    "anuladoPorId" INTEGER,

    CONSTRAINT "Abono_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Gasto" (
    "id" SERIAL NOT NULL,
    "creadoEn" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creadoPorId" INTEGER NOT NULL,
    "proveedor" TEXT NOT NULL,
    "concepto" TEXT NOT NULL,
    "numero" TEXT,
    "valor" INTEGER NOT NULL,
    "fecha" TEXT NOT NULL,
    "vence" TEXT,
    "nota" TEXT,
    "estado" "EstadoGasto" NOT NULL DEFAULT 'PENDIENTE',
    "pagadoEn" TIMESTAMPTZ(3),
    "pagadoPorId" INTEGER,
    "metodoPago" "MetodoPago",
    "cajaId" INTEGER,
    "foto" BYTEA,
    "fotoTipo" TEXT,

    CONSTRAINT "Gasto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Abono_cuentaId_idx" ON "Abono"("cuentaId");

-- CreateIndex
CREATE INDEX "Abono_cajaId_idx" ON "Abono"("cajaId");

-- CreateIndex
CREATE INDEX "Abono_creadoEn_idx" ON "Abono"("creadoEn");

-- CreateIndex
CREATE INDEX "Gasto_estado_vence_idx" ON "Gasto"("estado", "vence");

-- CreateIndex
CREATE INDEX "Gasto_cajaId_idx" ON "Gasto"("cajaId");

-- AddForeignKey
ALTER TABLE "Abono" ADD CONSTRAINT "Abono_cuentaId_fkey" FOREIGN KEY ("cuentaId") REFERENCES "Cuenta"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Abono" ADD CONSTRAINT "Abono_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Abono" ADD CONSTRAINT "Abono_cajaId_fkey" FOREIGN KEY ("cajaId") REFERENCES "SesionCaja"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Abono" ADD CONSTRAINT "Abono_anuladoPorId_fkey" FOREIGN KEY ("anuladoPorId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Gasto" ADD CONSTRAINT "Gasto_creadoPorId_fkey" FOREIGN KEY ("creadoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Gasto" ADD CONSTRAINT "Gasto_pagadoPorId_fkey" FOREIGN KEY ("pagadoPorId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Gasto" ADD CONSTRAINT "Gasto_cajaId_fkey" FOREIGN KEY ("cajaId") REFERENCES "SesionCaja"("id") ON DELETE SET NULL ON UPDATE CASCADE;
