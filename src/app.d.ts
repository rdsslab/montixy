declare global {
  namespace App {
    interface Locals {
      user: import('$lib/server/db/models').UserInstance | null;
    }
  }
}

export {};
