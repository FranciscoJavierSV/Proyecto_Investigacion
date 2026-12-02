const express = require('express');
const router = express.Router();
const { performance } = require("perf_hooks");
const { getDB } = require('../../config/db');
const { dbFetchDuration } = require('../../config/metrics');


// GET ALL products
router.get('/', async (req, res) => {
  try {
    const db = getDB();
    // Parametros de paginacion: size define la cantidad y offset el desplazamiento
    const limit = req.query.size === undefined ? 100 : Math.max(0, Number.parseInt(req.query.size, 10) || 0);
    const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
    const collection = db.collection('productos');

    const timeStart = performance.now();
    const productos = await collection.find({}).skip(offset).limit(limit).toArray();
    const timeEnd = performance.now();
    dbFetchDuration.labels({ api_type: 'rest', operation: 'productos_list' }).observe(timeEnd - timeStart);

    res.json({
      responseTimeMs: timeEnd - timeStart,
      productos
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;