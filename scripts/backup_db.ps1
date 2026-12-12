param(
  [string]$DbName = "job_apply_automation",
  [string]$MongoUri = "mongodb://127.0.0.1:27017",
  [string]$BackupRoot = ".\backups"
)

$ErrorActionPreference = "Stop"
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$targetDir = Join-Path $BackupRoot "$DbName`_$timestamp"
New-Item -ItemType Directory -Force -Path $targetDir | Out-Null

if (Get-Command mongodump -ErrorAction SilentlyContinue) {
  Write-Host "Running mongodump to $targetDir ..."
  mongodump --uri="$MongoUri" --db="$DbName" --out="$targetDir"
  Write-Host "Backup completed: $targetDir"
} else {
  Write-Host "mongodump not found. Exporting collections as JSON via Node.js..."
  $exportScript = @"
import fs from 'node:fs';
import path from 'node:path';
import { MongoClient } from 'mongodb';
const client = new MongoClient('$MongoUri');
await client.connect();
const db = client.db('$DbName');
const cols = await db.listCollections().toArray();
for (const c of cols) {
  const docs = await db.collection(c.name).find({}).toArray();
  fs.writeFileSync(path.join('$($targetDir.Replace('\','\\'))', c.name + '.json'), JSON.stringify(docs, null, 2));
}
await client.close();
"@
  node --input-type=module -e $exportScript
  Write-Host "JSON backup completed: $targetDir"
}
