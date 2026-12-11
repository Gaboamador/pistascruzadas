let runtime;
export function configureServices(services, options = {}) {
  if (runtime) throw new Error('La modalidad ya está inicializada.');
  runtime = Object.freeze({ services, mode: 'online', ...options });
}
export function getRuntime() {
  if (!runtime) throw new Error('La modalidad no está inicializada.');
  return runtime;
}
export function getServices() { return getRuntime().services; }
export function isLocal() { return getRuntime().mode !== 'online'; }
export function connectionMessage(message) { return isLocal() ? message.replace('conexión a internet', 'conexión con el anfitrión') : message; }
