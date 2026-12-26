import { mount } from "underreact";
import { App } from "./App";
import "./styles.css";

const root = document.getElementById("app");
if (root) {
  mount(root, App);
}
