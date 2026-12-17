-- Bitácora técnica para el monitoreo: fallas, rechazos, ingresos, cortes y reinicios (30 días).
CREATE TABLE "Evento" (
    "id" SERIAL NOT NULL,
    "creadoEn" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tipo" TEXT NOT NULL,
    "usuarioId" INTEGER,
    "ruta" TEXT,
    "codigo" INTEGER,
    "ms" INTEGER,
    "mensaje" TEXT,
    CONSTRAINT "Evento_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Evento_creadoEn_idx" ON "Evento"("creadoEn");
CREATE INDEX "Evento_tipo_creadoEn_idx" ON "Evento"("tipo", "creadoEn");
