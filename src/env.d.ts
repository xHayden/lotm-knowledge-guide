/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    reader: import("./lib/reader-state").ReaderState;
    account: import("./lib/auth").Account | null;
  }
}
