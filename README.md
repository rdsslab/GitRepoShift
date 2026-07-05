# RepoShift 🚀

**RepoShift** es una herramienta de consola interactiva desarrollada en Node.js diseñada para migrar de forma masiva, segura y transparente repositorios públicos de una cuenta de GitHub de origen a una cuenta de destino, conservando intacto todo el historial de commits, ramas y etiquetas (tags).

---

## 📌 ¿Qué Problema Soluciona?

Migrar múltiples repositorios entre cuentas de GitHub de forma manual es tedioso y propenso a errores. Además:
1. Las herramientas CLI tradicionales (como `gh cli`) requieren iniciar sesión globalmente (`gh auth login`), lo que puede **sobrescribir o comprometer las credenciales y sesiones de Git activas** en tu máquina local.
2. Al hacer push manual, es fácil olvidar ramas secundarias o etiquetas históricas.
3. Existe el riesgo de sobrescribir accidentalmente cambios nuevos en la cuenta de destino si el repositorio ya existía y contenía commits que no estaban en el origen.

**RepoShift soluciona esto:**
* Realiza peticiones directas a la API REST de GitHub.
* Inyecta el token de acceso (PAT) **únicamente en la URL de push de la operación**, asegurando que tus configuraciones de SSH, Git Credential Manager y sesiones locales no sufran ningún cambio.
* Cuenta con un **Detector de Divergencia** inteligente que compara el historial de Git entre origen y destino antes de subir el código, alertándote si hay commits únicos en el destino para evitar la pérdida de información.

---

## ✨ Características Principales

* 🔒 **Seguridad Absoluta:** Cero alteración de credenciales globales.
* ⚡ **Cero Dependencias Externas:** Desarrollado utilizando funciones nativas modernas de Node.js (como `fetch` global y `util.styleText`).
* 📂 **Caché y Estado Persistentes:** Almacena la lista de repositorios detectados en `repos.json` y el progreso de la migración en `migration_status.json` para que puedas continuar donde te quedaste.
* 🛡️ **Prevención de Pérdida de Datos (Divergence Guard):** Si detecta commits en el destino que no existen en el origen, te da opciones interactivas:
  * **Omitir (Skip)** el repositorio.
  * **Forzar (Force)** la sobrescritura (`git push --mirror --force`).
  * **Abortar** todo el proceso.
* 📝 **Aviso de Redirección Automático:** Si tienes permisos de escritura en la cuenta de origen, la herramienta puede actualizar automáticamente el archivo `README.md` del repositorio viejo con un banner llamativo que redirige a la nueva ubicación.

---

## ⚙️ Requisitos Previos

Antes de ejecutar RepoShift, asegúrate de tener instalado:
* [Node.js](https://nodejs.org/) (Versión 20 o superior).
* [Git](https://git-scm.com/) configurado en el sistema.

---

## 🔑 Cómo Obtener el Personal Access Token (PAT)

Para permitir que RepoShift cree repositorios en tu cuenta de destino y suba el código, necesitas generar un token de acceso en GitHub:

### Opción Recomendada: Token Clásico (Classic Token)
Los tokens clásicos son los más sencillos de configurar para este fin:
1. Entra a tu cuenta de GitHub y ve directo a la sección de tokens: [GitHub Personal Access Tokens (Classic)](https://github.com/settings/tokens).
2. Haz clic en **Generate new token** -> **Generate new token (classic)**.
3. Configura los campos:
   * **Note:** Ponle un nombre descriptivo (ej: `RepoShift Migrator`).
   * **Expiration:** Selecciona el tiempo que desees (ej: 30 días).
   * **Scopes:** Selecciona la casilla **`repo`** (esto marcará automáticamente todos los permisos necesarios para crear repositorios y realizar operaciones de Git push).
4. Baja al final y haz clic en **Generate token**.
5. **Copia el token inmediatamente** (comienza por `ghp_`). No se volverá a mostrar en pantalla.

---

## 🚀 Guía de Inicio Rápido

### 1. Configuración Inicial
Copia el archivo de plantilla `config.json` en la raíz del proyecto. Si no existe, al ejecutar el script por primera vez se generará automáticamente:

```json
{
  "sourceUser": "usuario-origen",
  "targetUser": "usuario-destino",
  "targetPat": "ghp_tuPersonalAccessTokenClasicoAqui",
  "readmeNotice": ""
}
```

* **sourceUser**: El nombre del usuario propietario de los repositorios públicos que deseas migrar (ej. `edwinspire`).
* **targetUser**: El nombre del usuario de la cuenta nueva/destino (ej. `rdsslab`).
* **targetPat**: El Personal Access Token (PAT) clásico copiado en el paso anterior.
* **readmeNotice**: *(Opcional)* Un mensaje personalizado en formato Markdown para agregar al final del `README.md` viejo. Si se deja vacío, se agregará un aviso estándar de migración en inglés y español.

> 💡 **Nota de Seguridad:** El archivo `config.json` ya está configurado en el `.gitignore` del proyecto para evitar que subas tus tokens y secretos por error a repositorios públicos.

### 2. Ejecutar la Aplicación
Instala y ejecuta el proyecto con:
```bash
npm start
```

### 3. Uso del Menú de Selección
Al iniciar, verás un listado de tus repositorios públicos del origen acompañados de su estado actual:
* `[ ]` Repositorio pendiente.
* `[✓]` Repositorio migrado con éxito previamente.
* `[!]` Repositorio que falló en un intento anterior.

Puedes seleccionar qué repositorios deseas migrar escribiendo en la consola:
* **Números individuales separados por comas:** `1, 3, 5`
* **Rangos de números:** `10-15`
* **Todo lo pendiente:** Escribe `all` para procesar de golpe todos los repositorios con estado pendiente o fallido.
* **Salir:** Escribe `q` para cerrar la aplicación.

---

## ⚠️ Advertencia Importante: Git LFS (Large File Storage)
Este script migrará de forma completa el código, ramas, etiquetas e historial de commits normales. Sin embargo, **los archivos gestionados mediante Git LFS (Large File Storage) no se migrarán automáticamente** (solo se transferirán sus punteros de texto). Si tus repositorios contienen binarios pesados rastreados con LFS, deberás realizar su migración de forma manual en el destino.
