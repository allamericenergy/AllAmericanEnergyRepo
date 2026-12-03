-- Column list a company's uploads use, one row per column in display order.
IF OBJECT_ID('dbo.tblUploadColumns', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.tblUploadColumns (
    [id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    [CompanyId] INT NOT NULL,
    [ColumnName] NVARCHAR(255) NOT NULL,
    [ColumnOrder] INT NOT NULL,
    [CreatedBy] NVARCHAR(255) NULL,
    [CreatedOn] DATETIME2 NOT NULL CONSTRAINT [DF_tblUploadColumns_CreatedOn] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [FK_tblUploadColumns_Company] FOREIGN KEY ([CompanyId]) REFERENCES dbo.tblCompany ([id]),
    CONSTRAINT [UQ_tblUploadColumns_Company_Column] UNIQUE ([CompanyId], [ColumnName])
  );
  CREATE INDEX [IX_tblUploadColumns_Company_Order] ON dbo.tblUploadColumns ([CompanyId], [ColumnOrder]);
END;
