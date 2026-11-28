-- AlterTable
ALTER TABLE "pay_calculations" ADD COLUMN     "other_deductions" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "pay_deductions" (
    "id" TEXT NOT NULL,
    "operation_id" TEXT NOT NULL,
    "assistant_id" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "created_by_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMPTZ(6),
    "removed_by_id" TEXT,

    CONSTRAINT "pay_deductions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pay_deductions_operation_id_date_idx" ON "pay_deductions"("operation_id", "date");

-- CreateIndex
CREATE INDEX "pay_deductions_assistant_id_date_idx" ON "pay_deductions"("assistant_id", "date");

-- AddForeignKey
ALTER TABLE "pay_deductions" ADD CONSTRAINT "pay_deductions_assistant_id_fkey" FOREIGN KEY ("assistant_id") REFERENCES "assistants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
