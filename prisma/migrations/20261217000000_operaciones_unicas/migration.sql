-- Una operación de dinero se registra una sola vez aunque el navegador la reenvíe tras un corte de red.
CREATE TABLE "Operacion" (
    "clave" TEXT NOT NULL,
    "refId" INTEGER,
    "creadaEn" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Operacion_pkey" PRIMARY KEY ("clave")
);
