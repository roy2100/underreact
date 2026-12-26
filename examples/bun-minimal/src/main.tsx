import { mount } from "underreact";
import { App } from "./App";

const root = document.getElementById("app");
if (!root) {
  throw new Error("Missing #app container");
}

mount(root, App);
