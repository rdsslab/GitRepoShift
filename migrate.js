/**
 * RepoShift - Herramienta de Migración de GitHub
 * 
 * Este script automatiza la migración masiva de repositorios públicos de una cuenta
 * de GitHub de origen a una cuenta de destino. Preserva todo el historial de commits,
 * ramas y etiquetas utilizando Git en modo espejo (mirror push) y de forma segura,
 * sin cerrar la sesión de Git de la máquina local.
 * 
 * @author Experto en Node.js (10+ años de experiencia)
 * @license ISC
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { styleText } from 'node:util';

// Configuración de constantes y rutas de archivos
const CONFIG_FILE = path.resolve('config.json');
const REPOS_FILE = path.resolve('repos.json');
const STATUS_FILE = path.resolve('migration_status.json');

// Directorios temporales para procesos de Git
const TEMP_MIRROR_DIR = path.resolve('temp_mirror');
const TEMP_DEST_DIR = path.resolve('temp_dest');
const TEMP_README_DIR = path.resolve('temp_readme');

// Banner inicial con estilo premium
const APP_BANNER = `
${styleText('bold', styleText('cyan', '┌──────────────────────────────────────────────────────────┐'))}
${styleText('bold', styleText('cyan', '│                   REPOSHIFT MIGRATOR                     │'))}
${styleText('bold', styleText('cyan', '│          GitHub Migration Tool - Safe & Clean            │'))}
${styleText('bold', styleText('cyan', '└──────────────────────────────────────────────────────────┘'))}
`;

/**
 * Muestra el aviso crítico de Git LFS (Large File Storage).
 * Requerido por especificación al inicio del script.
 */
function showLfsWarning() {
  console.log(styleText('bold', styleText('yellow', '\n⚠️  ADVERTENCIA DE GIT LFS:')));
  console.log(
    styleText('yellow', 
      '   Este script migrará todo el código, historial de commits, ramas y tags de forma segura.\n' +
      '   Sin embargo, los archivos gestionados a través de Git LFS (Large File Storage) NO serán migrados.\n' +
      '   Solo se copiarán sus archivos puntero. Si posees archivos binarios pesados en LFS,\n' +
      '   deberás migrarlos de forma manual.\n'
    )
  );
}

/**
 * Crea una interfaz readline para interactuar con la consola de forma asíncrona.
 * @returns {readline.Interface} Interfaz de lectura de consola.
 */
function createConsoleReader() {
  return readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
}

/**
 * Promete hacer una pregunta en consola y devolver la respuesta.
 * @param {readline.Interface} rl - Interfaz readline activa.
 * @param {string} query - Pregunta a mostrar.
 * @returns {Promise<string>} La respuesta del usuario.
 */
function askQuestion(rl, query) {
  return new Promise((resolve) => {
    rl.question(query, (answer) => {
      resolve(answer.trim());
    });
  });
}

/**
 * Carga el archivo de configuración `config.json`.
 * Si el archivo no existe, crea una plantilla vacía y detiene la ejecución.
 * 
 * @returns {object} Objeto de configuración de usuario.
 */
function loadOrCreateConfig() {
  if (!fs.existsSync(CONFIG_FILE)) {
    const template = {
      sourceUser: '',
      targetUser: '',
      targetPat: '',
      readmeNotice: ''
    };
    
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(template, null, 2), 'utf-8');
    
    console.log(styleText('bold', styleText('red', '\n❌ ERROR: Archivo config.json no encontrado.')));
    console.log(styleText('cyan', `   Se ha creado una plantilla vacía en: ${CONFIG_FILE}`));
    console.log(styleText('yellow', '   Por favor, edita ese archivo agregando tus credenciales de GitHub y vuelve a ejecutar el programa.'));
    console.log('   Campos requeridos:');
    console.log('     - sourceUser: Usuario dueño de los repositorios originales (ej. edwinspire)');
    console.log('     - targetUser: Usuario de la cuenta destino (ej. rdsslab)');
    console.log('     - targetPat: Personal Access Token (PAT) de la cuenta destino con permisos "repo"\n');
    
    process.exit(0);
  }

  try {
    const configData = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
    
    // Validamos campos obligatorios
    if (!configData.sourceUser || !configData.targetUser || !configData.targetPat) {
      console.log(styleText('bold', styleText('red', '\n❌ ERROR: El archivo config.json contiene campos vacíos.')));
      console.log(styleText('yellow', '   Asegúrate de configurar "sourceUser", "targetUser" y "targetPat" correctamente.\n'));
      process.exit(1);
    }
    
    return configData;
  } catch (error) {
    console.error(styleText('red', `Error al leer config.json: ${error.message}`));
    process.exit(1);
  }
}

/**
 * Carga el estado actual de las migraciones desde `migration_status.json`.
 * Si no existe, lo inicializa con un objeto vacío.
 * 
 * @returns {object} Base de datos del estado de migración.
 */
function loadMigrationStatus() {
  if (!fs.existsSync(STATUS_FILE)) {
    fs.writeFileSync(STATUS_FILE, JSON.stringify({}, null, 2), 'utf-8');
    return {};
  }
  try {
    return JSON.parse(fs.readFileSync(STATUS_FILE, 'utf-8'));
  } catch (error) {
    console.warn(styleText('yellow', `No se pudo parsear migration_status.json, se reiniciará: ${error.message}`));
    return {};
  }
}

/**
 * Guarda el estado de la migración para un repositorio específico.
 * 
 * @param {string} repoName - Nombre del repositorio.
 * @param {'completed'|'failed'} status - Nuevo estado.
 * @param {string|null} errorMsg - Mensaje de error en caso de fallo.
 */
function saveMigrationStatus(repoName, status, errorMsg = null) {
  const currentStatus = loadMigrationStatus();
  
  currentStatus[repoName] = {
    status,
    date: new Date().toISOString(),
    error: errorMsg
  };
  
  try {
    fs.writeFileSync(STATUS_FILE, JSON.stringify(currentStatus, null, 2), 'utf-8');
  } catch (error) {
    console.error(styleText('red', `Error al guardar migration_status.json: ${error.message}`));
  }
}

/**
 * Realiza peticiones HTTP a la API REST de GitHub.
 * Utiliza fetch nativo y encapsula cabeceras estándar de autenticación y API versioning.
 * 
 * @param {string} endpoint - Endpoint de la API (ej. /user/repos).
 * @param {string} token - Token de acceso personal (PAT). Si es nulo, no envía cabecera de autenticación.
 * @param {string} method - Método HTTP (GET, POST, etc.).
 * @param {object|null} body - Cuerpo de la petición (para POST/PATCH).
 * @returns {Promise<Response>} Respuesta de la petición HTTP.
 */
async function callGithubApi(endpoint, token = null, method = 'GET', body = null) {
  const url = endpoint.startsWith('http') ? endpoint : `https://api.github.com${endpoint}`;
  const headers = {
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'RepoShift-Migration-Tool',
    'X-GitHub-Api-Version': '2022-11-28'
  };

  if (token) {
    headers['Authorization'] = `token ${token}`;
  }

  const options = {
    method,
    headers
  };

  if (body && (method === 'POST' || method === 'PATCH' || method === 'PUT')) {
    options.body = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }

  return await fetch(url, options);
}

/**
 * Valida las credenciales comprobando la conexión con la API de GitHub.
 * Verifica la existencia del usuario origen y la validez del PAT del usuario destino.
 * 
 * @param {object} config - Objeto de configuración de usuario.
 * @returns {Promise<boolean>} Retorna true si todo es correcto, lanza excepción en caso contrario.
 */
async function verifyCredentials(config) {
  console.log(styleText('cyan', '🔍 Validando credenciales y conexión con GitHub API...'));

  // 1. Validar usuario origen (Petición pública)
  const sourceRes = await callGithubApi(`/users/${config.sourceUser}`);
  if (sourceRes.status !== 200) {
    throw new Error(`El usuario origen "${config.sourceUser}" no existe o no es accesible (HTTP ${sourceRes.status}).`);
  }
  const sourceData = await sourceRes.json();
  console.log(styleText('green', `   ✓ Usuario origen validado: ${sourceData.name || config.sourceUser} (${sourceData.public_repos} repositorios públicos)`));

  // 2. Validar PAT y usuario destino (Petición autenticada)
  const targetRes = await callGithubApi('/user', config.targetPat);
  if (targetRes.status !== 200) {
    throw new Error(`El Personal Access Token (PAT) destino es inválido o no tiene permisos (HTTP ${targetRes.status}).`);
  }
  const targetData = await targetRes.json();
  
  // Validamos si el login de la cuenta destino coincide (insensible a mayúsculas/minúsculas)
  if (targetData.login.toLowerCase() !== config.targetUser.toLowerCase()) {
    throw new Error(`El PAT corresponde al usuario "${targetData.login}", pero config.json especifica targetUser como "${config.targetUser}".`);
  }
  console.log(styleText('green', `   ✓ Credenciales y PAT destino validados para: ${targetData.login}`));
  
  return true;
}

/**
 * Obtiene la lista completa de repositorios del usuario origen.
 * Maneja paginación para garantizar que se lean más de 100 si existen.
 * 
 * @param {string} sourceUser - Nombre del usuario origen.
 * @returns {Promise<Array<object>>} Lista de repositorios encontrados.
 */
async function fetchAllSourceRepos(sourceUser) {
  console.log(styleText('cyan', `📦 Obteniendo repositorios públicos de "${sourceUser}"...`));
  let repos = [];
  let page = 1;
  const perPage = 100;
  
  while (true) {
    const res = await callGithubApi(`/users/${sourceUser}/repos?per_page=${perPage}&page=${page}`);
    if (res.status !== 200) {
      throw new Error(`No se pudieron obtener repositorios públicos del origen (HTTP ${res.status}).`);
    }
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) {
      break;
    }
    repos = repos.concat(data);
    if (data.length < perPage) {
      break;
    }
    page++;
  }
  
  // Guardamos en repos.json para caché
  fs.writeFileSync(REPOS_FILE, JSON.stringify(repos, null, 2), 'utf-8');
  console.log(styleText('green', `   ✓ Caché de repositorios actualizada. Se encontraron ${repos.length} repositorios.`));
  
  return repos;
}

/**
 * Carga los repositorios guardados en repos.json.
 * Si el archivo no existe o está vacío, los descarga llamando a la API.
 * 
 * @param {string} sourceUser - Nombre del usuario origen.
 * @returns {Promise<Array<object>>} Lista de repositorios.
 */
async function loadOrFetchRepos(sourceUser) {
  if (fs.existsSync(REPOS_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(REPOS_FILE, 'utf-8'));
      if (Array.isArray(data) && data.length > 0) {
        console.log(styleText('green', `✓ Cargados ${data.length} repositorios desde la caché local (${REPOS_FILE}).`));
        return data;
      }
    } catch (e) {
      console.warn(styleText('yellow', 'No se pudo leer repos.json de la caché, descargando nuevamente...'));
    }
  }
  return await fetchAllSourceRepos(sourceUser);
}

/**
 * Envuelve la ejecución de comandos del sistema (spawn) en una Promesa.
 * Soporta la impresión de la salida en tiempo real.
 * 
 * @param {string} cmd - Comando a ejecutar.
 * @param {Array<string>} args - Argumentos del comando.
 * @param {string} cwd - Directorio de trabajo.
 * @param {boolean} silent - Si es true, no muestra la salida en consola.
 * @returns {Promise<{code: number, stdout: string, stderr: string}>} Código de salida y streams capturados.
 */
function runCommand(cmd, args, cwd = process.cwd(), silent = true) {
  return new Promise((resolve, reject) => {
    // Desactivamos shell: true para evitar problemas de escape de argumentos (como mensajes de commit con espacios) en Windows
    const proc = spawn(cmd, args, { cwd, shell: false });
    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (data) => {
      const text = data.toString();
      stdout += text;
      if (!silent) {
        process.stdout.write(text);
      }
    });

    proc.stderr.on('data', (data) => {
      const text = data.toString();
      stderr += text;
      if (!silent) {
        process.stderr.write(text);
      }
    });

    proc.on('close', (code) => {
      if (code === 0) {
        resolve({ code, stdout, stderr });
      } else {
        reject(new Error(`Comando fallido (${cmd} ${args.join(' ')}). Código de salida: ${code}.\nError: ${stderr}`));
      }
    });
    
    proc.on('error', (err) => {
      reject(err);
    });
  });
}

/**
 * Elimina recursivamente archivos y carpetas locales de forma segura.
 * 
 * @param {string} dirPath - Ruta del directorio a borrar.
 */
function deleteDirectoryRecursive(dirPath) {
  if (fs.existsSync(dirPath)) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
    } catch (error) {
      console.warn(styleText('yellow', `Advertencia al eliminar directorio ${dirPath}: ${error.message}`));
    }
  }
}

/**
 * Verifica si el repositorio destino ya existe en la cuenta de GitHub de destino.
 * 
 * @param {string} targetUser - Usuario destino.
 * @param {string} targetPat - Personal Access Token.
 * @param {string} repoName - Nombre del repositorio a comprobar.
 * @returns {Promise<boolean>} Retorna true si ya existe, false si no existe.
 */
async function checkTargetRepoExists(targetUser, targetPat, repoName) {
  const res = await callGithubApi(`/repos/${targetUser}/${repoName}`, targetPat);
  if (res.status === 200) {
    return true;
  }
  if (res.status === 404) {
    return false;
  }
  throw new Error(`Error inesperado al comprobar existencia del repositorio de destino (HTTP ${res.status})`);
}

/**
 * Crea el repositorio en la cuenta de destino a través de la API REST de GitHub.
 * 
 * @param {string} targetPat - Personal Access Token.
 * @param {string} repoName - Nombre del repositorio.
 * @param {string|null} description - Descripción del repositorio original.
 * @returns {Promise<boolean>} Retorna true si se creó correctamente.
 */
async function createTargetRepository(targetPat, repoName, description) {
  console.log(styleText('cyan', `🛠️  Creando repositorio de destino "${repoName}" en GitHub...`));
  const body = {
    name: repoName,
    description: description || 'Migrated repository by RepoShift',
    private: false,
    has_issues: true,
    has_projects: true,
    has_wiki: true
  };

  const res = await callGithubApi('/user/repos', targetPat, 'POST', body);
  if (res.status === 201) {
    console.log(styleText('green', `   ✓ Repositorio "${repoName}" creado con éxito.`));
    return true;
  }
  
  const errData = await res.json().catch(() => ({}));
  throw new Error(`No se pudo crear el repositorio "${repoName}" en el destino. API dice: ${errData.message || res.statusText}`);
}

/**
 * Compara los historiales de Git entre el espejo origen y el repositorio destino ya existente.
 * Utiliza lógica avanzada de análisis de commits en un clon espejo temporal.
 * 
 * @param {object} config - Objeto de configuración del usuario.
 * @param {string} repoName - Nombre del repositorio.
 * @param {string} sourceMirrorPath - Ruta de la carpeta clonada espejo del origen.
 * @returns {Promise<boolean>} Retorna true si el destino contiene commits nuevos no presentes en origen.
 */
async function checkHistoryDivergence(config, repoName, sourceMirrorPath) {
  const targetMirrorPath = path.join(TEMP_DEST_DIR, `${repoName}.git`);
  
  // Limpiamos carpetas previas por seguridad
  deleteDirectoryRecursive(targetMirrorPath);
  fs.mkdirSync(TEMP_DEST_DIR, { recursive: true });

  try {
    // 1. Clonar el repositorio destino actual en modo espejo de forma silenciosa
    // Usamos el token inyectado en la URL para autenticación segura en destino
    const targetUrl = `https://${config.targetUser}:${config.targetPat}@github.com/${config.targetUser}/${repoName}.git`;
    await runCommand('git', ['clone', '--mirror', targetUrl, targetMirrorPath], process.cwd(), true);

    // 2. En el clon de destino, añadimos el clon espejo de origen como un control remoto
    // Usamos ruta absoluta local del clon origen para evitar tráfico de red innecesario
    await runCommand('git', ['remote', 'add', 'source_local', sourceMirrorPath], targetMirrorPath, true);

    // 3. Hacemos fetch a los branches de origen y los guardamos en una rama de rastreo remota específica
    await runCommand('git', ['fetch', 'source_local', 'refs/heads/*:refs/remotes/source_local/*'], targetMirrorPath, true);

    // 4. Analizamos si hay commits en las ramas de destino (all) que no estén al alcance del origen (remotes/source_local)
    // El comando git rev-list cuenta o lista dichos commits.
    const { stdout } = await runCommand(
      'git', 
      ['rev-list', '--all', '--not', '--remotes=source_local'], 
      targetMirrorPath, 
      true
    );

    const uniqueCommits = stdout.trim().split('\n').filter(Boolean);
    
    // Si la lista de hashes únicos no está vacía, el destino tiene historial divergente/nuevo
    return uniqueCommits.length > 0;
  } catch (error) {
    console.warn(styleText('yellow', `⚠️  Nota en análisis de divergencia: ${error.message}`));
    // Ante cualquier fallo en análisis (ej. repositorio destino vacío o recién creado), asumimos que no hay divergencia peligrosa
    return false;
  } finally {
    deleteDirectoryRecursive(targetMirrorPath);
  }
}

/**
 * Inserta un bloque de aviso de migración al final del archivo README.md del repositorio de origen.
 * Si el README no existe, se crea uno nuevo.
 * 
 * @param {string} repoPath - Ruta física del repositorio clonado.
 * @param {string} repoName - Nombre del repositorio.
 * @param {object} config - Objeto de configuración del usuario.
 */
function updateReadmeFile(repoPath, repoName, config) {
  // Buscamos el README en sus variantes más comunes de forma case-insensitive
  const files = fs.readdirSync(repoPath);
  let readmeName = 'README.md';
  const foundReadme = files.find(f => f.toLowerCase() === 'readme.md');
  if (foundReadme) {
    readmeName = foundReadme;
  }

  const readmeFullPath = path.join(repoPath, readmeName);
  
  // Construcción del bloque de aviso
  let noticeBlock = '';
  if (config.readmeNotice && config.readmeNotice.trim() !== '') {
    noticeBlock = `\n\n${config.readmeNotice}`;
  } else {
    noticeBlock = `

---

> 🚨 **IMPORTANT NOTICE / AVISO IMPORTANTE** 🚨
> 
> Due to force majeure and loss of access to this GitHub account, **this repository has been migrated and is now active at its new home**:
> 
> 👉 **[New Active Repository URL](https://github.com/${config.targetUser}/${repoName})** 👈
> 
> Please update your bookmarks, clones, and remotes. This version will no longer receive updates. Thank you for your understanding.
`;
  }

  let content = '';
  if (fs.existsSync(readmeFullPath)) {
    content = fs.readFileSync(readmeFullPath, 'utf-8');
  }

  // Evitamos inyectar de forma redundante si el bloque ya existe
  if (content.includes(`https://github.com/${config.targetUser}/${repoName}`)) {
    console.log(styleText('yellow', '   ℹ El aviso de migración ya está presente en el README.md.'));
    return false;
  }

  fs.writeFileSync(readmeFullPath, content + noticeBlock, 'utf-8');
  console.log(styleText('green', '   ✓ README.md actualizado con la nota de redirección.'));
  return true;
}

/**
 * Procesa la migración individual de un repositorio.
 * 
 * @param {object} repo - Objeto de metadatos del repositorio origen.
 * @param {object} config - Objeto de configuración de credenciales.
 * @param {boolean} writeToSource - Si el usuario aceptó actualizar el README origen.
 * @param {readline.Interface} rl - Interfaz readline activa.
 * @returns {Promise<boolean>} Retorna true si tuvo éxito.
 */
async function migrateRepository(repo, config, writeToSource, rl) {
  const repoName = repo.name;
  console.log(styleText('bold', styleText('cyan', `\n🚀 INICIANDO MIGRACIÓN: ${repoName} ...`)));
  
  const sourceMirrorPath = path.join(TEMP_MIRROR_DIR, `${repoName}.git`);
  const readmeClonePath = path.join(TEMP_README_DIR, repoName);
  
  // Aseguramos que limpiamos cualquier basura de ejecuciones interrumpidas
  deleteDirectoryRecursive(sourceMirrorPath);
  deleteDirectoryRecursive(readmeClonePath);

  let forcePush = false;

  try {
    // 1. Validar existencia en el destino
    const destExists = await checkTargetRepoExists(config.targetUser, config.targetPat, repoName);
    
    // 2. Clonar espejo origen de forma local temporal
    console.log(styleText('cyan', '   📥 Clonando repositorio espejo de origen...'));
    const sourceUrl = `https://github.com/${config.sourceUser}/${repoName}.git`;
    await runCommand('git', ['clone', '--mirror', sourceUrl, sourceMirrorPath]);

    if (destExists) {
      console.log(styleText('yellow', `   ⚠️ El repositorio "${repoName}" ya existe en la cuenta destino.`));
      
      // Analizar historial para ver si el destino tiene commits nuevos
      const isDiverged = await checkHistoryDivergence(config, repoName, sourceMirrorPath);
      
      if (isDiverged) {
        console.log(styleText('bold', styleText('red', `\n   🚨 ALERTA: ¡El repositorio destino "${repoName}" contiene commits nuevos que no están en el origen!`)));
        console.log('   Si haces un push espejo normal, el historial nuevo de la cuenta destino se PERDERÁ.');
        
        let decision = '';
        while (true) {
          console.log('   ¿Cómo deseas proceder?');
          console.log('     [O] Omitir este repositorio');
          console.log('     [F] Forzar sobreescritura (git push --mirror --force)');
          console.log('     [A] Abortar toda la migración');
          decision = await askQuestion(rl, '   Selecciona una opción (O/F/A) [O]: ');
          decision = (decision || 'O').toUpperCase();
          if (['O', 'F', 'A'].includes(decision)) {
            break;
          }
          console.log(styleText('red', '   Opción inválida. Intente de nuevo.'));
        }

        if (decision === 'O') {
          console.log(styleText('yellow', `   ⏭️ Omitiendo "${repoName}" a petición del usuario.`));
          saveMigrationStatus(repoName, 'failed', 'Divergencia detectada. Omitido por el usuario.');
          return false;
        } else if (decision === 'A') {
          console.log(styleText('red', '   🛑 Migración abortada por el usuario.'));
          process.exit(1);
        } else if (decision === 'F') {
          console.log(styleText('bold', styleText('yellow', '   ⚡ Forzando subida del espejo...')));
          forcePush = true;
        }
      } else {
        console.log(styleText('green', '   ✓ No hay divergencia detectada. Es seguro sobreescribir o actualizar.'));
      }
    } else {
      // Si no existe en el destino, lo creamos
      await createTargetRepository(config.targetPat, repoName, repo.description);
    }

    // 3. Subir en espejo al destino (Push mirror)
    console.log(styleText('cyan', '   📤 Subiendo repositorio espejo al destino...'));
    const targetPushUrl = `https://${config.targetUser}:${config.targetPat}@github.com/${config.targetUser}/${repoName}.git`;
    const pushArgs = ['push', '--mirror'];
    if (forcePush) {
      pushArgs.push('--force');
    }
    pushArgs.push(targetPushUrl);

    await runCommand('git', pushArgs, sourceMirrorPath);
    console.log(styleText('green', '   ✓ Repositorio espejo subido con éxito al destino.'));

    // 4. Si el push fue exitoso y el usuario habilitó escritura al origen:
    if (writeToSource) {
      console.log(styleText('cyan', '   📝 Clonando origen de forma convencional para actualizar el README.md...'));
      // Clonar convencional usando credenciales locales nativas (SSH/GCM)
      await runCommand('git', ['clone', sourceUrl, readmeClonePath]);

      const readmeUpdated = updateReadmeFile(readmeClonePath, repoName, config);
      
      if (readmeUpdated) {
        console.log(styleText('cyan', '   📤 Subiendo README.md modificado al origen viejo...'));
        
        // Comprobar si hay cambios antes de hacer commit para prevenir fallos silenciosos
        const statusCheck = await runCommand('git', ['status', '--porcelain'], readmeClonePath);
        
        if (statusCheck.stdout.trim() !== '') {
          await runCommand('git', ['add', '.'], readmeClonePath);
          await runCommand('git', ['commit', '-m', 'docs: add migration notice to README'], readmeClonePath);
          await runCommand('git', ['push', 'origin'], readmeClonePath);
          console.log(styleText('green', '   ✓ README.md subido correctamente al repositorio de origen.'));
        } else {
          console.log(styleText('yellow', '   ℹ No hay cambios en README.md que necesiten commit.'));
        }
      }
    }

    // Guardar estado exitoso
    saveMigrationStatus(repoName, 'completed');
    console.log(styleText('bold', styleText('green', `✅ MIGRACIÓN COMPLETADA CON ÉXITO: ${repoName}`)));
    return true;

  } catch (error) {
    console.error(styleText('bold', styleText('red', `❌ FALLO EN LA MIGRACIÓN DE ${repoName}:`)));
    console.error(styleText('red', `   Detalle: ${error.message}`));
    
    saveMigrationStatus(repoName, 'failed', error.message);
    return false;
  } finally {
    // Limpieza estricta de temporales locales
    deleteDirectoryRecursive(sourceMirrorPath);
    deleteDirectoryRecursive(readmeClonePath);
  }
}

/**
 * Analiza la selección del usuario y retorna los índices válidos mapeados de repositorios.
 * Soporta números individuales ("1"), listas de comas ("1,3,5"), rangos ("10-15") y "all".
 * 
 * @param {string} input - Entrada del usuario en texto.
 * @param {Array<object>} repos - Lista de repositorios cargados.
 * @param {object} statusDb - Estado de migraciones actuales.
 * @returns {Array<number>} Índices seleccionados (0-based).
 */
function parseUserSelection(input, repos, statusDb) {
  const cleanInput = input.trim().toLowerCase();
  
  if (cleanInput === 'all') {
    // Selecciona todos los que NO estén completados
    const indices = [];
    for (let i = 0; i < repos.length; i++) {
      const state = statusDb[repos[i].name];
      if (!state || state.status !== 'completed') {
        indices.push(i);
      }
    }
    return indices;
  }

  const selectedIndices = new Set();
  const parts = cleanInput.split(',');

  for (const part of parts) {
    const token = part.trim();
    if (token.includes('-')) {
      // Procesar rango
      const rangeParts = token.split('-');
      if (rangeParts.length === 2) {
        const start = parseInt(rangeParts[0], 10);
        const end = parseInt(rangeParts[1], 10);
        if (!isNaN(start) && !isNaN(end) && start <= end) {
          // Ajustamos a 0-based
          for (let idx = start; idx <= end; idx++) {
            if (idx >= 1 && idx <= repos.length) {
              selectedIndices.add(idx - 1);
            }
          }
        }
      }
    } else {
      // Procesar número individual
      const idx = parseInt(token, 10);
      if (!isNaN(idx) && idx >= 1 && idx <= repos.length) {
        selectedIndices.add(idx - 1);
      }
    }
  }

  return Array.from(selectedIndices).sort((a, b) => a - b);
}

/**
 * Limpia carpetas temporales generales que hayan quedado huérfanas de ejecuciones abruptas previas.
 */
function cleanGlobalTempDirs() {
  deleteDirectoryRecursive(TEMP_MIRROR_DIR);
  deleteDirectoryRecursive(TEMP_DEST_DIR);
  deleteDirectoryRecursive(TEMP_README_DIR);
}

/**
 * Función principal y punto de entrada de la aplicación.
 * Orquesta toda la interacción del menú de consola y la migración asíncrona secuencial.
 */
async function main() {
  console.clear();
  console.log(APP_BANNER);
  showLfsWarning();

  // Asegurar que las carpetas temporales globales estén limpias antes de arrancar
  cleanGlobalTempDirs();

  // 1. Cargar archivo de configuración
  const config = loadOrCreateConfig();

  // 2. Validar conexión y credenciales de GitHub
  try {
    await verifyCredentials(config);
  } catch (error) {
    console.error(styleText('bold', styleText('red', '\n❌ ERROR DE CREDENCIALES/CONEXIÓN:')));
    console.error(styleText('red', `   ${error.message}\n`));
    process.exit(1);
  }

  // 3. Obtener repositorios y base de datos de estado
  let repos = [];
  try {
    repos = await loadOrFetchRepos(config.sourceUser);
  } catch (error) {
    console.error(styleText('bold', styleText('red', '\n❌ ERROR AL OBTENER REPOSITORIOS:')));
    console.error(styleText('red', `   ${error.message}\n`));
    process.exit(1);
  }

  if (repos.length === 0) {
    console.log(styleText('yellow', `\n⚠️  El usuario origen "${config.sourceUser}" no posee repositorios públicos disponibles para migrar.`));
    process.exit(0);
  }

  // Crear lector de consola interactivo
  const rl = createConsoleReader();

  // 4. Preguntar sobre acceso de escritura al origen (README update logic)
  console.log('');
  const writeAccessAns = await askQuestion(
    rl,
    '¿Tienes acceso de escritura en la cuenta de origen para actualizar los archivos README.md? (s/N): '
  );
  const writeToSource = ['s', 'si', 'y', 'yes'].includes(writeAccessAns.toLowerCase());
  
  if (writeToSource) {
    console.log(styleText('green', '   ✓ Habilitada la actualización del README.md en el origen.'));
  } else {
    console.log(styleText('yellow', '   ⏭️  Se omitirá la edición del README.md original.'));
  }

  // Bucle principal de ejecución del menú
  while (true) {
    const statusDb = loadMigrationStatus();

    console.log(styleText('bold', '\n--- MENU DE SELECCIÓN DE REPOSITORIOS ---'));
    console.log('Estados: [✓] Migrado con éxito | [ ] Pendiente | [!] Fallido\n');

    // Imprimir listado de repositorios
    for (let i = 0; i < repos.length; i++) {
      const repoName = repos[i].name;
      const state = statusDb[repoName];
      
      let badge = styleText('white', '[ ]');
      let statusDetail = styleText('dim', 'Pendiente');

      if (state) {
        if (state.status === 'completed') {
          badge = styleText('green', '[✓]');
          statusDetail = styleText('green', `Completado el ${new Date(state.date).toLocaleDateString()}`);
        } else if (state.status === 'failed') {
          badge = styleText('red', '[!]');
          statusDetail = styleText('red', `Falló: ${state.error || 'error desconocido'}`);
        }
      }

      console.log(`  ${badge} ${styleText('bold', (i + 1).toString().padStart(2, ' '))}. ${repoName.padEnd(35)} (${statusDetail})`);
    }

    console.log('\nOpciones de selección:');
    console.log('  - Números separados por coma (ej: 1,3,5)');
    console.log('  - Rango de números (ej: 4-8)');
    console.log('  - "all" para seleccionar todos los repositorios pendientes y fallidos');
    console.log('  - "q" para salir de la aplicación\n');

    const selectionInput = await askQuestion(rl, 'Introduce tu selección o comando: ');

    if (selectionInput.toLowerCase() === 'q') {
      console.log(styleText('cyan', '\nGracias por utilizar RepoShift. ¡Hasta luego!\n'));
      break;
    }

    const selectedIndices = parseUserSelection(selectionInput, repos, statusDb);

    if (selectedIndices.length === 0) {
      console.log(styleText('red', '\n⚠️  Selección vacía o inválida. Inténtalo de nuevo.'));
      continue;
    }

    console.log(styleText('bold', styleText('yellow', `\nSe han seleccionado ${selectedIndices.length} repositorio(s) para procesar.`)));
    const confirmRun = await askQuestion(rl, '¿Confirmar ejecución? (s/N): ');
    
    if (!['s', 'si', 'y', 'yes'].includes(confirmRun.toLowerCase())) {
      console.log(styleText('yellow', '\nEjecución cancelada. Volviendo al menú.'));
      continue;
    }

    // Procesamos en serie para evitar colisiones y tener logs limpios
    let successCount = 0;
    let failCount = 0;

    for (const idx of selectedIndices) {
      const repo = repos[idx];
      const success = await migrateRepository(repo, config, writeToSource, rl);
      if (success) {
        successCount++;
      } else {
        failCount++;
      }
    }

    console.log(styleText('bold', styleText('cyan', '\n================ MIGRACIÓN FINALIZADA ================')));
    console.log(styleText('green', `   Repositorios migrados con éxito: ${successCount}`));
    console.log(styleText('red', `   Repositorios fallidos: ${failCount}`));
    console.log(styleText('cyan', '======================================================'));
  }

  // Cierre final del lector de consola
  rl.close();
  // Limpieza final de directorios temporales por cortesía
  cleanGlobalTempDirs();
}

// Arranca la aplicación manejando promesas caídas
main().catch((error) => {
  console.error(styleText('bold', styleText('red', '\n💥 ERROR FATAL INESPERADO EN EL PROCESO PRINCIPAL:')));
  console.error(error);
  cleanGlobalTempDirs();
  process.exit(1);
});
