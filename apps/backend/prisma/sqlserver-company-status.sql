-- Run before deploying the Company Status feature. Safe to run again.
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID('dbo.tbl_CompanyStatus', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.tbl_CompanyStatus (
    [id] INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_tbl_CompanyStatus PRIMARY KEY,
    [Status] NVARCHAR(100) NOT NULL CONSTRAINT UQ_tbl_CompanyStatus_Status UNIQUE,
    CONSTRAINT CK_tbl_CompanyStatus_Status CHECK (LEN(LTRIM(RTRIM([Status]))) > 0)
  );
END;

IF COL_LENGTH('dbo.tblCompany', 'CompanyStatusId') IS NULL
BEGIN
  ALTER TABLE dbo.tblCompany ADD [CompanyStatusId] INT NULL;
END;

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_tblCompany_CompanyStatus')
BEGIN
  EXEC(N'ALTER TABLE dbo.tblCompany ADD CONSTRAINT FK_tblCompany_CompanyStatus
    FOREIGN KEY ([CompanyStatusId]) REFERENCES dbo.tbl_CompanyStatus([id]);');
END;

COMMIT TRANSACTION;
