.PHONY: deps up down clean format lint test test-unit test-integration test-ui test-e2e test-e2e-firefox test-e2e-postgres check-coverage mutation-deps test-mutation test-mutation-api test-mutation-db test-mutation-frontend test-mutation-cli test-mutation-thumbnailer test-mutation-changed cli seed up-docker up-docker-images down-docker seed-docker up-postgres download-exelearning-editor check-exelearning-editor

# Variables
BUN = bun
EXELEARNING_EDITOR_DIR = apps/api/static/exelearning-editor
EXELEARNING_EDITOR_INDEX = $(EXELEARNING_EDITOR_DIR)/static/index.html
EXELEARNING_EDITOR_REPO = exelearning/exelearning

# Default target
all: up

deps:
	$(BUN) install

up: deps seed ensure-exelearning-editor
	$(BUN) run dev

# Descarga el editor solo si no existe
ensure-exelearning-editor:
	@if [ ! -f $(EXELEARNING_EDITOR_INDEX) ]; then \
		$(MAKE) download-exelearning-editor; \
	else \
		echo "Editor eXeLearning ya descargado."; \
	fi

down:
	-@lsof -ti:3000 | xargs kill 2>/dev/null
	-@lsof -ti:5173 | xargs kill 2>/dev/null
	@echo "Servicios detenidos"

up-api:
	$(BUN) run dev:api

up-frontend:
	$(BUN) run dev:frontend

clean:
	rm -rf .coverage
	rm -rf dist
	rm -rf build
	rm -rf playwright-report
	rm -rf test-results
	rm -rf .mutation
	rm -rf local-data
	find . -name "*.log" -type f -delete

format:
	$(BUN) run format

# Biome comprobaba lint y formato a la vez (`biome check .`); con las
# herramientas nativas son dos comandos y la puerta mantiene las dos partes.
lint:
	$(BUN) run lint:check
	$(BUN) run format:check

check-tracking:
	$(BUN) run check-tracking

check-types:
	$(BUN) run check-types

check-test-files:
	$(BUN) run check-test-files

design-lint:
	$(BUN) run design:lint

test:
	$(BUN) run test

test-standard:
	$(BUN) run test:standard

test-unit:
	@echo "Running unit tests..."
	$(BUN) run test:unit

test-integration:
	@echo "Running integration tests..."
	$(BUN) run test:integration

test-ui:
	@echo "Running UI tests..."
	$(BUN) run test:ui

test-all: test test-e2e

test-e2e:
	@echo "Checking E2E browser environment (chromium)..."
	$(BUN) run test:e2e:preflight chromium
	@echo "Running E2E tests (chromium)..."
	$(BUN) run test:e2e

test-e2e-firefox:
	@echo "Checking E2E browser environment (firefox)..."
	$(BUN) run test:e2e:preflight firefox
	@echo "Running E2E tests (firefox)..."
	$(BUN) run test:e2e:firefox

test-e2e-postgres:
	@echo "Starting PostgreSQL for E2E tests..."
	@docker compose -f e2e/docker-compose.postgres.yml up -d --wait
	@echo "Checking E2E browser environment (chromium)..."
	@$(BUN) run test:e2e:preflight chromium
	@echo "Running E2E tests with PostgreSQL..."
	@DATABASE_URL="postgres://e2e_user:e2e_password@localhost:5432/e2e_db" $(BUN) run test:e2e; \
		RET=$$?; \
		docker compose -f e2e/docker-compose.postgres.yml down -v; \
	if [ $$RET -ne 0 ]; then false; fi

check-coverage:
	@echo "Checking coverage threshold..."
	$(BUN) run check-coverage

# Pruebas de mutación (ADR-0053, docs/operaciones/mutation-testing.md).
# StrykerJS vive en tools/mutation, aislado del proyecto; necesita Node >= 22.
# No forman parte de `make test`: tardan de minutos a horas.
mutation-deps:
	$(BUN) run mutation:deps

test-mutation: mutation-deps
	$(BUN) run test:mutation

test-mutation-api: mutation-deps
	$(BUN) run test:mutation:api

test-mutation-db: mutation-deps
	$(BUN) run test:mutation:db

test-mutation-frontend: mutation-deps
	$(BUN) run test:mutation:frontend

test-mutation-cli: mutation-deps
	$(BUN) run test:mutation:cli

test-mutation-thumbnailer: mutation-deps
	$(BUN) run test:mutation:thumbnailer

# Solo los ficheros productivos cambiados respecto a BASE (main por defecto).
test-mutation-changed: mutation-deps
	MUTATION_CHANGED=$(or $(BASE),main) $(BUN) run test:mutation:changed

cli:
	$(BUN) run --filter '@procomun/cli' cli -- $(ARGS)

seed:
	$(BUN) run --filter '@procomun/cli' cli -- seed

up-postgres: deps
	@echo "Levantando PostgreSQL en Docker para desarrollo local..."
	@docker compose up -d --wait db
	@echo "Ejecutando seed sobre PostgreSQL real..."
	@DATABASE_URL="postgres://procomun:procomun@localhost:5432/procomun" \
		$(BUN) run --filter '@procomun/cli' cli -- seed
	@echo "Arrancando API + frontend local con PostgreSQL real..."
	@DATABASE_URL="postgres://procomun:procomun@localhost:5432/procomun" \
		FRONTEND_URL="http://localhost:5173" \
		BETTER_AUTH_URL="http://localhost:5173" \
		$(BUN) run dev

# eXeLearning: descarga el editor estático desde la última release de GitHub
download-exelearning-editor:
	@echo "Descargando editor estático de eXeLearning..."
	@mkdir -p $(EXELEARNING_EDITOR_DIR)
	@RELEASE_URL=$$(curl -s "https://api.github.com/repos/$(EXELEARNING_EDITOR_REPO)/releases/latest" \
		| grep -o '"browser_download_url": *"[^"]*exelearning-static[^"]*\.zip"' \
		| head -1 \
		| cut -d'"' -f4); \
	if [ -z "$$RELEASE_URL" ]; then \
		echo "Error: No se encontró el asset exelearning-static en la última release."; \
		echo "Buscando cualquier .zip..."; \
		RELEASE_URL=$$(curl -s "https://api.github.com/repos/$(EXELEARNING_EDITOR_REPO)/releases/latest" \
			| grep -o '"browser_download_url": *"[^"]*\.zip"' \
			| head -1 \
			| cut -d'"' -f4); \
	fi; \
	if [ -z "$$RELEASE_URL" ]; then \
		echo "Error: No se encontró ningún .zip en la release."; \
		exit 1; \
	fi; \
	echo "Descargando: $$RELEASE_URL"; \
	curl -L -o /tmp/exelearning-static.zip "$$RELEASE_URL"; \
	echo "Extrayendo en $(EXELEARNING_EDITOR_DIR)/..."; \
	rm -rf $(EXELEARNING_EDITOR_DIR)/*; \
	unzip -o -q /tmp/exelearning-static.zip -d $(EXELEARNING_EDITOR_DIR); \
	rm /tmp/exelearning-static.zip; \
	echo "Editor eXeLearning descargado en $(EXELEARNING_EDITOR_DIR)/"
	@$(MAKE) check-exelearning-editor

check-exelearning-editor:
	@sh apps/api/scripts/check-editor.sh "$(EXELEARNING_EDITOR_DIR)/static"

# Docker — levanta sistema completo (db + api + frontend + seed)
up-docker:
	docker compose up --build -d

# Igual, pero con las imágenes que publica el CI en ghcr.io en vez de
# construirlas. Para servidores: la del thumbnailer instala Chromium y sus
# bibliotecas al construirse, tarda minutos y necesita salida a Internet.
up-docker-images:
	docker compose pull
	docker compose up --no-build -d

down-docker:
	docker compose down

seed-docker:
	docker compose up --build seed
