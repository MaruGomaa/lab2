const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Student = require('../modules/Student');
const Course = require('../modules/Course');
const User = require('../modules/User');

const JWT_SECRET = process.env.JWT_SECRET || 'supersecret_for_lab_123';

const enrollments = {}; 

const normalizeEmail = (e) => (e || '').trim().toLowerCase();
const emailIsValid = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

function applyFilterSortPaginate(items, { filter, options } = {}) {
  let result = items.slice();

  if (filter) {
    result = result.filter(item => {
      let ok = true;
      if (filter.major && (item.major || '').toLowerCase() !== filter.major.toLowerCase()) ok = false;
      if (filter.nameContains && !( (item.name||'').toLowerCase().includes(filter.nameContains.toLowerCase()) )) ok = false;
      if (filter.emailContains && !( (item.email||'').toLowerCase().includes(filter.emailContains.toLowerCase()) )) ok = false;
      if (filter.minAge != null && (item.age == null || item.age < filter.minAge)) ok = false;
      if (filter.maxAge != null && (item.age == null || item.age > filter.maxAge)) ok = false;

      if (filter.codePrefix && !( (item.code||'').toLowerCase().startsWith(filter.codePrefix.toLowerCase()) )) ok = false;
      if (filter.titleContains && !( (item.title||'').toLowerCase().includes(filter.titleContains.toLowerCase()) )) ok = false;
      if (filter.instructor && (item.instructor || '').toLowerCase() !== filter.instructor.toLowerCase()) ok = false;
      if (filter.minCredits != null && (item.credits == null || item.credits < filter.minCredits)) ok = false;
      if (filter.maxCredits != null && (item.credits == null || item.credits > filter.maxCredits)) ok = false;

      return ok;
    });
  }

  const sortBy = options?.sortBy;
  const sortOrder = (options?.sortOrder || 'ASC').toUpperCase();
  if (sortBy) {
    result.sort((a,b) => {
      const av = a[sortBy];
      const bv = b[sortBy];
      if (av == null && bv == null) return 0;
      if (av == null) return sortOrder === 'ASC' ? -1 : 1;
      if (bv == null) return sortOrder === 'ASC' ? 1 : -1;
      if (typeof av === 'string') return sortOrder === 'ASC' ? av.localeCompare(bv) : bv.localeCompare(av);
      return sortOrder === 'ASC' ? (av > bv ? 1 : av < bv ? -1 : 0) : (av < bv ? 1 : av > bv ? -1 : 0);
    });
  }

  const offset = Math.max(0, options?.offset || 0);
  const rawLimit = options?.limit != null ? options.limit : 10;
  const limit = Math.min(Math.max(rawLimit, 1), 50);
  return result.slice(offset, offset + limit);
}

function requireAuth(context) {
  if (!context.user) throw new Error('UNAUTHENTICATED');
}

module.exports = {
  Query: {
    getAllStudents: async (_, { filter, options }) => {
      const docs = await Student.find().lean();
      return applyFilterSortPaginate(docs, { filter, options });
    },
    getStudent: async (_, { id }) => {
      return await Student.findById(id);
    },
    getAllCourses: async (_, { filter, options }) => {
      const docs = await Course.find().lean();
      return applyFilterSortPaginate(docs, { filter, options });
    },
    getCourse: async (_, { id }) => {
      return await Course.findById(id);
    }
  },

  Student: {
    courses: async (parent) => {
      const courseIds = enrollments[parent.id] || [];
      const cs = await Course.find({ _id: { $in: courseIds } });
      return cs;
    },
    coursesCount: (parent) => (enrollments[parent.id] || []).length
  },

  Course: {
    students: async (parent) => {
      const studentIds = Object.entries(enrollments)
        .filter(([sid, arr]) => arr.includes(String(parent.id)))
        .map(([sid]) => sid);
      const s = await Student.find({ _id: { $in: studentIds } });
      return s;
    },
    studentsCount: (parent) => {
      return Object.values(enrollments).reduce((acc, arr) => acc + (arr.includes(String(parent.id)) ? 1 : 0), 0);
    }
  },

  Mutation: {
    signup: async (_, { email, password }) => {
      const normalized = normalizeEmail(email);
      if (!emailIsValid(normalized)) throw new Error('INVALID_EMAIL');
      if (!password || password.length < 6) throw new Error('PASSWORD_TOO_SHORT');

      const exists = await User.findOne({ email: { $regex: `^${normalized}$`, $options: 'i' } });
      if (exists) throw new Error('EMAIL_EXISTS');

      const hash = await bcrypt.hash(password, 10);
      const user = await User.create({ email: normalized, passwordHash: hash });
      const token = jwt.sign({ userId: user._id, email: user.email }, JWT_SECRET);
      return { token, user: { id: user._id.toString(), email: user.email } };
    },

    login: async (_, { email, password }) => {
      const normalized = normalizeEmail(email);
      const user = await User.findOne({ email: { $regex: `^${normalized}$`, $options: 'i' } });
      if (!user) throw new Error('USER_NOT_FOUND');
      const ok = await bcrypt.compare(password, user.passwordHash);
      if (!ok) throw new Error('INVALID_PASSWORD');
      const token = jwt.sign({ userId: user._id, email: user.email }, JWT_SECRET);
      return { token, user: { id: user._id.toString(), email: user.email } };
    },

    addStudent: async (_, { input }, context) => {
      requireAuth(context);
      const normalized = normalizeEmail(input.email);
      if (!emailIsValid(normalized)) throw new Error('INVALID_EMAIL');
      if (input.age != null && input.age < 16) throw new Error('AGE_MUST_BE_16_PLUS');

      const dup = await Student.findOne({ email: { $regex: `^${normalized}$`, $options: 'i' } });
      if (dup) throw new Error('STUDENT_EMAIL_EXISTS');

      const created = await Student.create({
        name: input.name,
        email: normalized,
        age: input.age,
        major: input.major || null
      });
      return created;
    },

    updateStudent: async (_, { id, input }, context) => {
      requireAuth(context);
      if (input.email) {
        const norm = normalizeEmail(input.email);
        if (!emailIsValid(norm)) throw new Error('INVALID_EMAIL');
        const dup = await Student.findOne({ _id: { $ne: id }, email: { $regex: `^${norm}$`, $options: 'i' } });
        if (dup) throw new Error('STUDENT_EMAIL_EXISTS');
        input.email = norm;
      }
      if (input.age != null && input.age < 16) throw new Error('AGE_MUST_BE_16_PLUS');

      const updated = await Student.findByIdAndUpdate(id, input, { new: true });
      if (!updated) throw new Error('STUDENT_NOT_FOUND');
      return updated;
    },

    deleteStudent: async (_, { id }, context) => {
      requireAuth(context);
      const removed = await Student.findByIdAndDelete(id);
      if (!removed) throw new Error('STUDENT_NOT_FOUND');
      delete enrollments[id];
      return true;
    },

    addCourse: async (_, { input }, context) => {
      requireAuth(context);
      const codeNorm = (input.code || '').trim();
      if (!codeNorm) throw new Error('INVALID_CODE');
      if (input.credits == null || input.credits < 1 || input.credits > 6) throw new Error('CREDITS_MUST_BE_1_TO_6');

      const dup = await Course.findOne({ code: { $regex: `^${codeNorm}$`, $options: 'i' } });
      if (dup) throw new Error('COURSE_CODE_EXISTS');

      const created = await Course.create({
        title: input.title,
        code: codeNorm,
        credits: input.credits,
        instructor: input.instructor || null
      });
      return created;
    },

    updateCourse: async (_, { id, input }, context) => {
      requireAuth(context);
      if (input.code) {
        const codeNorm = input.code.trim();
        const dup = await Course.findOne({ _id: { $ne: id }, code: { $regex: `^${codeNorm}$`, $options: 'i' } });
        if (dup) throw new Error('COURSE_CODE_EXISTS');
        input.code = codeNorm;
      }
      if (input.credits != null && (input.credits < 1 || input.credits > 6)) throw new Error('CREDITS_MUST_BE_1_TO_6');

      const updated = await Course.findByIdAndUpdate(id, input, { new: true });
      if (!updated) throw new Error('COURSE_NOT_FOUND');
      return updated;
    },

    deleteCourse: async (_, { id }, context) => {
      requireAuth(context);
      const removed = await Course.findByIdAndDelete(id);
      if (!removed) throw new Error('COURSE_NOT_FOUND');
      for (const sid of Object.keys(enrollments)) {
        enrollments[sid] = enrollments[sid].filter(cid => cid !== id);
      }
      return true;
    },

    enrollStudent: async (_, { studentId, courseId }, context) => {
      requireAuth(context);
      const student = await Student.findById(studentId);
      if (!student) throw new Error('STUDENT_NOT_FOUND');
      const course = await Course.findById(courseId);
      if (!course) throw new Error('COURSE_NOT_FOUND');

      if (!enrollments[studentId]) enrollments[studentId] = [];
      if (!enrollments[studentId].includes(courseId)) enrollments[studentId].push(courseId);
      return student;
    },

    unenrollStudent: async (_, { studentId, courseId }, context) => {
      requireAuth(context);
      const student = await Student.findById(studentId);
      if (!student) throw new Error('STUDENT_NOT_FOUND');
      const course = await Course.findById(courseId);
      if (!course) throw new Error('COURSE_NOT_FOUND');

      if (!enrollments[studentId]) enrollments[studentId] = [];
      enrollments[studentId] = enrollments[studentId].filter(cid => cid !== courseId);
      return student;
    }
  }
};
