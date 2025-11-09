const mongoose = require('mongoose');

const courseSchema = new mongoose.Schema({
  title: { type: String, required: true },
  code: { type: String, required: true, unique: true },
  credits: { type: Number, required: true, min: 1, max: 6 },
  instructor: { type: String }
}, { timestamps: true });

module.exports = mongoose.model('Course', courseSchema);
