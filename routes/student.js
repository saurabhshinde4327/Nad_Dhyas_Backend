const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const bcrypt = require('bcrypt');

// POST /api/student/login - Student login with Email and Password (Contact Number)
router.post('/login', async (req, res) => {
    const connection = await pool.getConnection();
    
    try {
        const { email, password } = req.body;
        
        if (!email || !password) {
            return res.status(400).json({
                success: false,
                error: 'Email and Password are required'
            });
        }
        
        // Ensure student_credentials table exists with email support
        try {
            await connection.execute(`
                CREATE TABLE IF NOT EXISTS student_credentials (
                    credential_id INT AUTO_INCREMENT PRIMARY KEY,
                    admission_id INT NOT NULL UNIQUE,
                    username VARCHAR(255) NOT NULL,
                    email VARCHAR(255) NULL,
                    password VARCHAR(255) NOT NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    INDEX idx_username (username),
                    INDEX idx_email (email),
                    INDEX idx_admission_id (admission_id),
                    CONSTRAINT fk_student_credentials_admission
                        FOREIGN KEY (admission_id)
                        REFERENCES admission_form(admission_id)
                        ON DELETE CASCADE
                        ON UPDATE CASCADE
                )
            `);
            
            // Add email column if it doesn't exist (for existing tables)
            try {
                await connection.execute(`SELECT email FROM student_credentials LIMIT 1`);
            } catch (err) {
                if (err.code === 'ER_BAD_FIELD_ERROR') {
                    await connection.execute(`ALTER TABLE student_credentials ADD COLUMN email VARCHAR(255) NULL`);
                    await connection.execute(`CREATE INDEX idx_email ON student_credentials(email)`);
                }
            }
        } catch (err) {
            console.error('Error setting up student_credentials table:', err);
        }
        
        // Search for student by email first, then fallback to username (for backward compatibility)
        let [credentials] = await connection.execute(
            `SELECT sc.credential_id, sc.admission_id, sc.username, sc.email, sc.password,
                    af.full_name, af.phone, af.email_id, af.branch, af.admission_date, af.form_no
             FROM student_credentials sc
             INNER JOIN admission_form af ON sc.admission_id = af.admission_id
             WHERE sc.email = ? OR af.email_id = ?`,
            [email.trim(), email.trim()]
        );
        
        // If no credentials found, check if student exists in admission_form (for legacy students)
        if (credentials.length === 0) {
            const [students] = await connection.execute(
                `SELECT admission_id, full_name, phone, email_id, branch, admission_date, form_no 
                 FROM admission_form 
                 WHERE email_id = ? AND phone = ?`,
                [email.trim(), password.trim()]
            );
            
            if (students.length === 0) {
                return res.status(401).json({
                    success: false,
                    error: 'Invalid Email or Password'
                });
            }
            
            // Legacy student found - create credentials entry with email
            const student = students[0];
            const hashedPassword = await bcrypt.hash(password.trim(), 10);
            
            try {
                await connection.execute(
                    `INSERT INTO student_credentials (admission_id, username, email, password)
                     VALUES (?, ?, ?, ?)
                     ON DUPLICATE KEY UPDATE
                     email = VALUES(email),
                     password = VALUES(password)`,
                    [student.admission_id, student.full_name, student.email_id || email.trim(), hashedPassword]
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
                email: student.email_id,
                branch: student.branch,
                formNo: student.form_no
            });
            return;
        }
        
        const credential = credentials[0];
        
        // Verify password (contact number) using bcrypt
        const passwordMatch = await bcrypt.compare(password.trim(), credential.password);
        
        if (!passwordMatch) {
            return res.status(401).json({
                success: false,
                error: 'Invalid Email or Password'
            });
        }
        
        res.json({
            success: true,
            studentId: credential.admission_id,
            fullName: credential.full_name,
            phone: credential.phone,
            email: credential.email_id || credential.email,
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
            `SELECT * FROM donation_fee WHERE admission_id = ? ORDER BY donation_id DESC`,
            [admissionId]
        );
        
        // Calculate total paid fee from all payments
        const totalPaid = donations.reduce((sum, d) => sum + (parseFloat(d.amount_paid) || 0), 0);
        
        const donation = donations.length > 0 ? donations[0] : null;
        
        // Get payment history
        const paymentHistory = donations.map(d => ({
            amount: parseFloat(d.amount_paid) || 0,
            transactionId: d.transaction_id,
            paymentType: d.payment_type,
            paidDate: d.created_at || new Date().toISOString()
        }));
        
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
            amountPaid: totalPaid || 0,
            totalFee: 10000, // Total course fee
            remainingFee: Math.max(0, 10000 - (totalPaid || 0)),
            transactionId: donation?.transaction_id || null,
            paymentType: donation?.payment_type || null,
            paymentHistory: paymentHistory || []
        };
        
        res.json(studentData);
        
    } catch (error) {
        console.error('Student Data Fetch Error:', error);
        res.status(500).json({ error: 'Failed to fetch student data' });
    } finally {
        connection.release();
    }
});

// POST /api/student/:id/payment - Make fee payment
router.post('/:id/payment', async (req, res) => {
    const connection = await pool.getConnection();
    
    try {
        const admissionId = parseInt(req.params.id);
        const { amount, transactionId, paymentType } = req.body;
        
        if (isNaN(admissionId)) {
            return res.status(400).json({ 
                success: false,
                error: 'Invalid admission ID' 
            });
        }
        
        if (!amount || amount <= 0) {
            return res.status(400).json({ 
                success: false,
                error: 'Valid payment amount is required' 
            });
        }
        
        if (!transactionId || !transactionId.trim()) {
            return res.status(400).json({ 
                success: false,
                error: 'Transaction ID is required' 
            });
        }
        
        // Verify student exists
        const [students] = await connection.execute(
            `SELECT admission_id FROM admission_form WHERE admission_id = ?`,
            [admissionId]
        );
        
        if (students.length === 0) {
            return res.status(404).json({ 
                success: false,
                error: 'Student not found' 
            });
        }
        
        // Get current total paid
        const [currentPayments] = await connection.execute(
            `SELECT COALESCE(SUM(amount_paid), 0) as total_paid FROM donation_fee WHERE admission_id = ?`,
            [admissionId]
        );
        
        const currentTotal = parseFloat(currentPayments[0].total_paid) || 0;
        const newTotal = currentTotal + parseFloat(amount);
        
        // Check if total exceeds course fee (10000)
        if (newTotal > 10000) {
            return res.status(400).json({ 
                success: false,
                error: `Payment amount exceeds remaining fee. Remaining fee is ₹${(10000 - currentTotal).toFixed(2)}` 
            });
        }
        
        // Insert payment record
        await connection.execute(
            `INSERT INTO donation_fee (admission_id, amount_paid, transaction_id, payment_type)
             VALUES (?, ?, ?, ?)`,
            [admissionId, parseFloat(amount), transactionId.trim(), paymentType || 'Partial']
        );
        
        res.json({
            success: true,
            message: 'Payment recorded successfully',
            totalPaid: newTotal,
            remainingFee: 10000 - newTotal
        });
        
    } catch (error) {
        console.error('Payment Error:', error);
        res.status(500).json({ 
            success: false,
            error: error.message || 'Failed to record payment' 
        });
    } finally {
        connection.release();
    }
});

module.exports = router;

