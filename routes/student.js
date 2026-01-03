const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const bcrypt = require('bcrypt');

// POST /api/student/login - Student login with Full Name and Mobile Number
router.post('/login', async (req, res) => {
    const connection = await pool.getConnection();
    
    try {
        const { username, password } = req.body;
        
        if (!username || !password) {
            return res.status(400).json({
                success: false,
                error: 'Full Name and Mobile Number are required'
            });
        }
        
        // Ensure student_credentials table exists
        try {
            await connection.execute(`
                CREATE TABLE IF NOT EXISTS student_credentials (
                    credential_id INT AUTO_INCREMENT PRIMARY KEY,
                    admission_id INT NOT NULL UNIQUE,
                    username VARCHAR(255) NOT NULL,
                    password VARCHAR(255) NOT NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    INDEX idx_username (username),
                    INDEX idx_admission_id (admission_id),
                    CONSTRAINT fk_student_credentials_admission
                        FOREIGN KEY (admission_id)
                        REFERENCES admission_form(admission_id)
                        ON DELETE CASCADE
                        ON UPDATE CASCADE
                )
            `);
        } catch (err) {
            console.error('Error setting up student_credentials table:', err);
        }
        
        // Search for student credentials by username (full name)
        let [credentials] = await connection.execute(
            `SELECT sc.credential_id, sc.admission_id, sc.username, sc.password,
                    af.full_name, af.phone, af.branch, af.admission_date, af.form_no
             FROM student_credentials sc
             INNER JOIN admission_form af ON sc.admission_id = af.admission_id
             WHERE sc.username = ?`,
            [username.trim()]
        );
        
        // If no credentials found, check if student exists in admission_form (for legacy students)
        if (credentials.length === 0) {
            const [students] = await connection.execute(
                `SELECT admission_id, full_name, phone, branch, admission_date, form_no 
                 FROM admission_form 
                 WHERE full_name = ? AND phone = ?`,
                [username.trim(), password.trim()]
            );
            
            if (students.length === 0) {
                return res.status(401).json({
                    success: false,
                    error: 'Invalid Full Name or Mobile Number'
                });
            }
            
            // Legacy student found - create credentials entry
            const student = students[0];
            const hashedPassword = await bcrypt.hash(password.trim(), 10);
            
            try {
                await connection.execute(
                    `INSERT INTO student_credentials (admission_id, username, password)
                     VALUES (?, ?, ?)`,
                    [student.admission_id, username.trim(), hashedPassword]
                );
            } catch (insertErr) {
                // If insert fails (e.g., duplicate), continue with login
                console.log('Note: Could not create credentials entry:', insertErr.message);
            }
            
            // Return success for legacy student
            res.json({
                success: true,
                studentId: student.admission_id,
                fullName: student.full_name,
                phone: student.phone,
                branch: student.branch,
                formNo: student.form_no
            });
            return;
        }
        
        const credential = credentials[0];
        
        // Verify password (mobile number) using bcrypt
        const passwordMatch = await bcrypt.compare(password.trim(), credential.password);
        
        if (!passwordMatch) {
            return res.status(401).json({
                success: false,
                error: 'Invalid Full Name or Mobile Number'
            });
        }
        
        res.json({
            success: true,
            studentId: credential.admission_id,
            fullName: credential.full_name,
            phone: credential.phone,
            branch: credential.branch,
            formNo: credential.form_no
        });
        
    } catch (error) {
        console.error('Student Login Error:', error);
        res.status(500).json({
            success: false,
            error: error.message || 'Login failed'
        });
    } finally {
        connection.release();
    }
});

// GET /api/student/:id - Get student details
router.get('/:id', async (req, res) => {
    const connection = await pool.getConnection();
    
    try {
        const admissionId = parseInt(req.params.id);
        
        if (isNaN(admissionId)) {
            return res.status(400).json({ error: 'Invalid admission ID' });
        }
        
        // Get admission form data
        const [admissions] = await connection.execute(
            `SELECT * FROM admission_form WHERE admission_id = ?`,
            [admissionId]
        );
        
        if (admissions.length === 0) {
            return res.status(404).json({ error: 'Student not found' });
        }
        
        const admission = admissions[0];
        
        // Get music preferences
        const [preferences] = await connection.execute(
            `SELECT * FROM music_preferences WHERE admission_id = ?`,
            [admissionId]
        );
        
        const preference = preferences.length > 0 ? preferences[0] : null;
        
        // Get donation/fee information
        const [donations] = await connection.execute(
            `SELECT * FROM donation_fee WHERE admission_id = ?`,
            [admissionId]
        );
        
        const donation = donations.length > 0 ? donations[0] : null;
        
        // Build course description
        const courseDetails = [];
        if (preference) {
            if (preference.instrumental_selection) {
                courseDetails.push(preference.instrumental_selection);
            }
            if (preference.indian_classical_vocal) {
                courseDetails.push(preference.indian_classical_vocal);
            }
            if (preference.dance) {
                courseDetails.push(preference.dance);
            }
        }
        
        const musicType = courseDetails.length > 0 ? courseDetails.join(' + ') : 'N/A';
        
        const studentData = {
            admissionId: admission.admission_id,
            fullName: admission.full_name,
            address: admission.address,
            phone: admission.phone,
            email: admission.email_id,
            dateOfBirth: admission.date_of_birth,
            age: admission.age,
            branch: admission.branch,
            admissionDate: admission.admission_date,
            formNo: admission.form_no,
            panCard: admission.pan_card,
            aadharCard: admission.aadhar_card,
            photo: admission.photo,
            musicType: musicType,
            instrumental: preference?.instrumental_selection || null,
            vocal: preference?.indian_classical_vocal || null,
            dance: preference?.dance || null,
            diplomaAdmissionYear: preference?.diploma_admission_year || null,
            joiningDate: preference?.joining_date || null,
            educationalActivities: preference?.education_job_details || null,
            amountPaid: donation?.amount_paid || 100,
            transactionId: donation?.transaction_id || null,
            paymentType: donation?.payment_type || null
        };
        
        res.json(studentData);
        
    } catch (error) {
        console.error('Student Data Fetch Error:', error);
        res.status(500).json({ error: 'Failed to fetch student data' });
    } finally {
        connection.release();
    }
});

module.exports = router;

