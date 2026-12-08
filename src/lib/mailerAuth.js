import { auth } from './firebase';

// Hlavička pro volání mailer.php na serveru tour-pragenses.com.
// Server odešle e-mail jen přihlášenému uživateli aplikace:
// proto se ke každému požadavku přikládá přihlašovací průkaz z Firebase.
export async function mailerHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  const user = auth.currentUser;
  if (user) headers['X-Firebase-Token'] = await user.getIdToken();
  return headers;
}
