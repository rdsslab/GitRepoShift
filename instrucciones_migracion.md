# Instrucciones para la Implementación de "RepoShift" (Herramienta de Migración de GitHub)

Este documento contiene las especificaciones detalladas que un agente de IA debe seguir para implementar la aplicación de consola **RepoShift**, diseñada para migrar de forma masiva y segura repositorios públicos de una cuenta de GitHub de origen a una cuenta de destino, conservando todo el historial de commits, ramas y etiquetas, sin comprometer sesiones activas en la máquina local.

---

## 1. Nombre Propuesto para el Proyecto
* **Nombre sugerido**: **`RepoShift`** (Corto, descriptivo, significa "desplazar/mover repositorios").
* **Nombres alternativos**: `GitPort`, `HubShift`.

---

## 2. Requerimientos de Parametrización y Configuración

El script debe leer su configuración inicial de un archivo `config.json` ubicado en la raíz del script. Si el archivo no existe, debe crearse automáticamente a partir de una plantilla con campos vacíos y guiar al usuario para completarlo.

### Campos obligatorios en `config.json`:
* `sourceUser`: Nombre del usuario de la cuenta antigua (ej. `edwinspire`).
* `targetUser`: Nombre del usuario de la cuenta nueva (ej. `rdsslab`).
* `targetPat`: Personal Access Token (PAT) de la nueva cuenta con permisos `repo` (para crear repositorios y hacer push).
* `readmeNotice`: Mensaje personalizado que se agregará al final de los `README.md` viejos. Si está vacío, se usará el mensaje por defecto detallado más abajo.

---

## 3. Mensajes por Defecto y Advertencias Obligatorias

### Advertencia de Git LFS (Mostrar al inicio del script):
El script debe imprimir en consola una advertencia llamativa en color rojo o amarillo antes de comenzar el menú de selección:
> ⚠️ **ADVERTENCIA DE GIT LFS**: Este script migrará todo el código, historial de commits, ramas y tags de forma segura. Sin embargo, **los archivos gestionados a través de Git LFS (Large File Storage) NO serán migrados**. Solo se copiarán sus archivos puntero. Si posees archivos binarios pesados en LFS, deberás migrarlos de forma manual.

### Mensaje por Defecto de Redirección del README (Llamativo en Markdown):
Si `readmeNotice` está vacío en `config.json`, el script añadirá exactamente este bloque al final del archivo `README.md` de los repositorios viejos:

```markdown

---

> 🚨 **IMPORTANT NOTICE / AVISO IMPORTANTE** 🚨
> 
> Due to force majeure and loss of access to this GitHub account, **this repository has been migrated and is now active at its new home**:
> 
> 👉 **[New Active Repository URL](https://github.com/{{targetUser}}/{{repoName}})** 👈
> 
> Please update your bookmarks, clones, and remotes. This version will no longer receive updates. Thank you for your understanding.
```

---

## 4. Estrategia de Autenticación Segura (SIN Cierre de Sesión)

Para no arriesgar la sesión activa de la cuenta vieja en la máquina local, el agente de IA debe implementar la autenticación de la siguiente manera:

1. **Obtener lista de repositorios viejos (Lectura)**:
   * Realizar una petición HTTP GET pública a la API de GitHub:
     `https://api.github.com/users/{{sourceUser}}/repos?per_page=100`
     *Nota: No requiere autenticación porque los repositorios son públicos.*
2. **Crear repositorios en la cuenta nueva**:
   * Usar la API REST de GitHub mediante peticiones HTTP `POST` a `https://api.github.com/user/repos` utilizando el `targetPat` en las cabeceras (`Authorization: token {{targetPat}}`).
   * **NUNCA** ejecutar `gh auth login` o comandos del CLI que puedan alterar la sesión de la máquina local.
3. **Subida en Espejo (Push Mirror) al nuevo destino**:
   * Inyectar el `targetPat` directamente en la URL de push de Git:
     `git push --mirror https://{{targetUser}}:{{targetPat}}@github.com/{{targetUser}}/{{repoName}}.git`
4. **Push del README modificado al origen viejo**:
   * Clonar el repositorio antiguo normalmente y aplicar la nota en el `README.md`.
   * Ejecutar un `git push origin main` estándar. Como la sesión vieja ya está activa en la máquina local mediante SSH o el Credential Manager del sistema, Git usará esa sesión de forma transparente sin configuraciones adicionales.

---

## 5. Lógica del Menú de Consola e Interactividad

El script de Node.js debe:
1. Validar la configuración y comprobar la conexión con la API de GitHub.
2. Leer los repositorios desde un archivo local `repos.json`. Si no existe o está vacío, llamar a la API pública de GitHub para obtener la lista del `sourceUser` y escribirla en `repos.json`.
3. Cargar el estado actual de `migration_status.json` (crearlo si no existe).
4. Mostrar un menú de consola enumerado:
   * `[✓]` Repositorios ya migrados con éxito.
   * `[ ]` Repositorios pendientes.
   * `[!]` Repositorios con fallos previos.
5. Permitir al usuario introducir números individuales, listas separadas por comas (ej. `1,3,5`) o rangos (ej. `10-15`), o la palabra `all` para procesar todos los pendientes.

---

## 6. Lógica de Verificación Robusta y Prevención de Sobreescrituras

Antes de iniciar el proceso de subida para cada repositorio seleccionado:
1. **Comprobar existencia**: Hacer un GET a `https://api.github.com/repos/{{targetUser}}/{{repoName}}` usando el `targetPat`.
2. **Verificar divergencia**:
   * Si el repositorio destino ya existe, el script debe clonar el destino temporalmente y verificar si el último commit (HEAD) del repositorio origen se encuentra en el historial del destino.
   * Si el destino tiene commits nuevos que no están en el origen, alertar al usuario en la consola e interrumpir el proceso para ese repositorio, solicitando confirmación interactiva:
     * *(O) Omitir*
     * *(F) Forzar sobreescritura (`git push --mirror --force`)*
     * *(A) Abortar*

---

## 7. Estructura de Archivos del Proyecto

El agente debe crear los siguientes archivos dentro de la carpeta del proyecto `migration-tool/`:
1. `migrate.js`: Archivo principal con la lógica del CLI, menú, ejecución de comandos y peticiones API.
2. `config.json`: Configuración de usuarios y tokens.
3. `migration_status.json`: Base de datos de estado que guarda `{ "repoName": { "status": "completed"|"failed", "date": "...", "error": "..." } }`.
4. `repos.json`: Lista caché de repositorios detectados.

---

## 8. Pasos de Ejecución para cada Repositorio (Secuencia Exacta)

Para cada repositorio procesado, el agente de IA debe implementar los siguientes comandos síncronos en Node.js usando `child_process`:

1. Crear repositorio en destino usando la API REST (POST).
2. Clonar espejo: `git clone --mirror https://github.com/{{sourceUser}}/{{repoName}}.git temp_mirror/{{repoName}}.git`
3. Subir espejo:
   `cd temp_mirror/{{repoName}}.git && git push --mirror https://{{targetUser}}:{{targetPat}}@github.com/{{targetUser}}/{{repoName}}.git`
4. **Si el push es exitoso**, proceder a inyectar el README en el original:
   * Si el usuario confirmó que tiene acceso de escritura al origen:
     * Clonar repositorio viejo de forma normal: `git clone https://github.com/{{sourceUser}}/{{repoName}}.git temp_readme/{{repoName}}`
     * Leer `README.md`, añadir el bloque de aviso al final y guardarlo.
     * Commit y Push: `cd temp_readme/{{repoName}} && git commit -am "docs: add migration notice to README" && git push origin`
5. Eliminar carpetas temporales `temp_mirror` y `temp_readme`.
6. Guardar estado como `completed` en `migration_status.json`.
