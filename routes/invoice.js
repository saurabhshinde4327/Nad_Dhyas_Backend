const express = require('express');
const router = express.Router();
const pool = require('../config/database');

// GET /api/invoice/:id - Get invoice data for a student
router.get('/:id', async (req, res) => {
    try {
        const admissionId = parseInt(req.params.id);
        
        if (isNaN(admissionId)) {
            return res.status(400).json({ error: 'Invalid admission ID' });
        }
        
        // Get admission form data
        const [admissions] = await pool.execute(
            `SELECT * FROM admission_form WHERE admission_id = ?`,
            [admissionId]
        );
        
        if (admissions.length === 0) {
            return res.status(404).json({ error: 'Student not found' });
        }
        
        const admission = admissions[0];
        
        // Get music preferences
        const [preferences] = await pool.execute(
            `SELECT * FROM music_preferences WHERE admission_id = ?`,
            [admissionId]
        );
        
        const preference = preferences.length > 0 ? preferences[0] : null;
        
        // Get donation/fee information
        const [donations] = await pool.execute(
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
        
        // Generate invoice number
        const invoiceNumber = `INV-${admissionId}-${Date.now().toString().slice(-6)}`;
        
        const invoiceData = {
            fullName: admission.full_name,
            invoiceNumber: invoiceNumber,
            createdAt: admission.admission_date,
            branch: admission.branch,
            formNo: admission.form_no || null,
            panCard: admission.pan_card || null,
            aadharCard: admission.aadhar_card || null,
            phone: admission.phone || null,
            diplomaAdmissionYear: preference?.diploma_admission_year || null,
            musicType: musicType,
            instruments: preference?.instrumental_selection ? [preference.instrumental_selection] : [],
            vocalStyle: preference?.indian_classical_vocal || null,
            danceStyles: preference?.dance ? [preference.dance] : [],
            amountPaid: donation?.amount_paid || 100, // Use actual amount from database
            transactionId: donation?.transaction_id || null,
            paymentType: donation?.payment_type || null
        };
        
        res.json(invoiceData);
        
    } catch (error) {
        console.error('Invoice Fetch Error:', error);
        res.status(500).json({ error: 'Failed to fetch invoice' });
    }
});

module.exports = router;

