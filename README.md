# Cricket Intelligence & Analytics Platform

Modular cricket data ingestion pipeline (Python + PostgreSQL) and REST analytics backend (NestJS + Prisma).

## Project Structure

- `backend/` — NestJS TypeScript REST API & Prisma ORM schema
- `data-pipeline/` — Python Cricsheet downloader, JSON parser, validator, Open-Meteo weather client, and PostgreSQL importer
- `data/` — Raw downloaded archives (`data/raw/cricsheet/`), processed outputs, and JSON import reports (`data/reports/`)
- `documentation/` — Database, ingestion, and API documentation

## Quick Setup

1. Install PostgreSQL and Node.js (v20+).
2. Configure `backend/.env` from `backend/.env.example`.
3. Install backend dependencies & push Prisma schema:
   ```bash
   cd backend && npm install && npx prisma db push
   ```
4. Install Python pipeline dependencies & run ingestion:
   ```bash
   cd data-pipeline && pip3 install -r requirements.txt
   python3 scripts/import_cricsheet.py
   ```
5. Start the NestJS API:
   ```bash
   cd backend && npm run start:dev
   ```
