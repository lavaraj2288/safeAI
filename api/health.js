import { handleHealth } from '../src/apiHandlers.js';

export default function handler(req, res) {
  handleHealth(req, res);
}
