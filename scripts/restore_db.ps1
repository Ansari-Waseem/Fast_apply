param(
  [Parameter(Mandatory = $true)]
  [string]$BackupPath,
  [string]$DbName = "job_apply_automation",
  [string]$MongoUri = "mongodb://127.0.0.1:27017"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $BackupPath)) {
  throw "Backup path not found: $BackupPath"
}

$dumpSubdir = Join-Path $BackupPath $DbName
if ((Get-Command mongorestore -ErrorAction SilentlyContinue) -and (Test-Path $dumpSubdir)) {
  Write-Host "Restoring via mongorestore from $dumpSubdir ..."
  mongorestore --uri="$MongoUri" --db="$DbName" --drop "$dumpSubdir"
  Write-Host "Restore completed."
} else {
  Write-Host "Restoring JSON collection files from $BackupPath ..."
  $restoreScript = @"
import fs from 'node:fs';
import path from 'node:path';
import { MongoClient } from 'mongodb';
const dir = '$($BackupPath.Replace('\','\\'))';
const client = new MongoClient('$MongoUri');
await client.connect();
const db = client.db('$DbName');
for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
  const colName = path.basename(file, '.json');
  const docs = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  if (docs.length > 0) {
    await db.collection(colName).deleteMany({});
    await db.collection(colName).insertMany(docs);
  }
}
await client.close();
"@
  node --input-type=module -e $restoreScript
  Write-Host "JSON restore completed."
}
