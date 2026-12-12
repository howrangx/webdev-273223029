// The variables the app cannot start without, in every environment.
const ALWAYS_REQUIRED = ['DATABASE_URL'];

// The variables the app also needs when NODE_ENV is production.
const PRODUCTION_REQUIRED = ['PUBLIC_BASE_URL'];

// Returns the names of the required variables that are unset or empty in env, in a fixed order.
function missingVariables(env) {
  const required = env.NODE_ENV === 'production' ? [...ALWAYS_REQUIRED, ...PRODUCTION_REQUIRED] : ALWAYS_REQUIRED;
  return required.filter((name) => !env[name]);
}

module.exports = { missingVariables };
