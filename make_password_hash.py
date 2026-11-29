"""Creates the .env file with the admin login. The password is stored only as a salted hash.
Usage: python make_password_hash.py"""
import base64, getpass, hashlib, os
from pathlib import Path

ENV = Path(__file__).resolve().parent / '.env'
b64 = lambda b: base64.b64encode(b).decode()

def main():
    if ENV.exists() and input('.env already exists. Overwrite? (y/N) ').strip().lower() != 'y':
        return
    user = input('Username [KAREACM]: ').strip() or 'KAREACM'
    pw = getpass.getpass('Password: ')
    if pw != getpass.getpass('Repeat password: '):
        return print('Passwords do not match.')
    weak = len(pw) < 12 or not (any(c.isupper() for c in pw) and any(c.islower() for c in pw) and any(c.isdigit() for c in pw))
    if weak and input('This password is weak and easy to guess. Use it anyway? (y/N) ').strip().lower() != 'y':
        return
    salt = os.urandom(16)
    digest = hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    ENV.write_text(f'ADMIN_USER={user}\nADMIN_PASSWORD_HASH=scrypt${b64(salt)}${b64(digest)}\nCOOKIE_SECURE=false\n')
    os.chmod(ENV, 0o600)
    print('Saved .env (keep it private, it is git-ignored). Start the server with: python app.py')

if __name__ == '__main__':
    main()
