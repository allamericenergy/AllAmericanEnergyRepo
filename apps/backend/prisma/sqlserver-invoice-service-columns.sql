-- Invoice columns shown for a utility's product (Organization -> invoiceServiceColumns).
-- One row per selected column of that product's invoice table
-- (tbl_Power_UtilityInvoices / tbl_Gas_UtilityInvoices / tbl_Water_UtilityInvoices),
-- in display order. The meter view's Related Invoice List shows these columns.
-- The API also creates this table on first use when the database user may.
IF OBJECT_ID('dbo.invoiceServiceColumns', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.invoiceServiceColumns (
    [id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    [UtilityId] INT NOT NULL,
    [ProductId] INT NOT NULL,
    [ColumnName] NVARCHAR(255) NOT NULL,
    [ColumnOrder] INT NOT NULL,
    [CreatedBy] NVARCHAR(255) NULL,
    [CreatedOn] DATETIME2 NOT NULL CONSTRAINT [DF_invoiceServiceColumns_CreatedOn] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [FK_invoiceServiceColumns_Utility] FOREIGN KEY ([UtilityId]) REFERENCES dbo.tbl_Utility ([id]),
    CONSTRAINT [FK_invoiceServiceColumns_Product] FOREIGN KEY ([ProductId]) REFERENCES dbo.tbl_Product ([id]),
    CONSTRAINT [UQ_invoiceServiceColumns_Utility_Product_Column] UNIQUE ([UtilityId], [ProductId], [ColumnName])
  );
  CREATE INDEX [IX_invoiceServiceColumns_Utility_Product_Order] ON dbo.invoiceServiceColumns ([UtilityId], [ProductId], [ColumnOrder]);
END;
