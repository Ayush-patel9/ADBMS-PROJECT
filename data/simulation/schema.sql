CREATE SCHEMA IF NOT EXISTS adbms_sim;
CREATE TABLE IF NOT EXISTS adbms_sim.department (
  department_id INTEGER PRIMARY KEY,
  department_code VARCHAR(8) NOT NULL UNIQUE,
  department_name VARCHAR(80) NOT NULL,
  campus VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS adbms_sim.student (
  student_id INTEGER PRIMARY KEY,
  full_name VARCHAR(100) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  birth_date DATE NOT NULL,
  city VARCHAR(80) NOT NULL
);
CREATE TABLE IF NOT EXISTS adbms_sim.instructor (
  instructor_id INTEGER PRIMARY KEY,
  department_id INTEGER NOT NULL REFERENCES adbms_sim.department(department_id),
  full_name VARCHAR(100) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  hired_on DATE NOT NULL
);
CREATE TABLE IF NOT EXISTS adbms_sim.course (
  course_id INTEGER PRIMARY KEY,
  department_id INTEGER NOT NULL REFERENCES adbms_sim.department(department_id),
  instructor_id INTEGER NOT NULL REFERENCES adbms_sim.instructor(instructor_id),
  course_code VARCHAR(12) NOT NULL UNIQUE,
  title VARCHAR(120) NOT NULL,
  credits SMALLINT NOT NULL CHECK (credits BETWEEN 1 AND 6)
);
CREATE TABLE IF NOT EXISTS adbms_sim.enrollment (
  student_id INTEGER NOT NULL REFERENCES adbms_sim.student(student_id),
  course_id INTEGER NOT NULL REFERENCES adbms_sim.course(course_id),
  term CHAR(6) NOT NULL,
  enrolled_on DATE NOT NULL,
  grade NUMERIC(4,1),
  PRIMARY KEY (student_id, course_id, term)
);
