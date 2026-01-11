/**
 * Database Connection Diagnostic Tool
 * Run this to test and diagnose database connection issues
 * Usage: node test-db-connection.js
 */

require('dotenv').config();
const mysql = require('mysql2/promise');

async function testConnection() {
    console.log('🔍 Database Connection Diagnostic Tool\n');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
    
    // Display current configuration (hide password)
    console.log('📋 Current Configuration:');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`DB_HOST:     ${process.env.DB_HOST || 'localhost (default)'}`);
    console.log(`DB_USER:     ${process.env.DB_USER || 'root (default)'}`);
    console.log(`DB_PASSWORD: ${process.env.DB_PASSWORD ? '***' + process.env.DB_PASSWORD.slice(-2) : '(empty/default)'}`);
    console.log(`DB_NAME:     ${process.env.DB_NAME || 'Music_dept (default)'}`);
    console.log(`DB_PORT:     ${process.env.DB_PORT || '3306 (default)'}`);
    console.log('');
    
    // Test connection
    console.log('🔌 Testing Connection...\n');
    
    try {
        const connection = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost',
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || '',
            database: process.env.DB_NAME || 'Music_dept',
            port: process.env.DB_PORT || 3306,
            connectTimeout: 5000
        });
        
        console.log('✅ Connection Successful!\n');
        
        // Test query
        try {
            const [rows] = await connection.execute('SELECT DATABASE() as current_db, USER() as current_user, CONNECTION_ID() as conn_id');
            console.log('📊 Connection Info:');
            console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
            console.log(`Current Database: ${rows[0].current_db}`);
            console.log(`Current User:     ${rows[0].current_user}`);
            console.log(`Connection ID:    ${rows[0].conn_id}`);
            console.log('');
            
            // Check if required tables exist
            console.log('🔍 Checking Required Tables...');
            const [tables] = await connection.execute(`
                SELECT TABLE_NAME 
                FROM information_schema.TABLES 
                WHERE TABLE_SCHEMA = ?
                ORDER BY TABLE_NAME
            `, [process.env.DB_NAME || 'Music_dept']);
            
            const requiredTables = [
                'admission_form',
                'music_preferences',
                'donation_fee',
                'form_counters',
                'donations',
                'root_admin',
                'student_credentials'
            ];
            
            const existingTables = tables.map(t => t.TABLE_NAME);
            console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
            
            for (const table of requiredTables) {
                const exists = existingTables.includes(table);
                console.log(`${exists ? '✅' : '❌'} ${table.padEnd(25)} ${exists ? 'EXISTS' : 'MISSING'}`);
            }
            console.log('');
            
        } catch (queryError) {
            console.log('⚠️  Connected but query failed:', queryError.message);
        }
        
        await connection.end();
        console.log('✅ All tests completed successfully!\n');
        
    } catch (error) {
        console.log('❌ Connection Failed!\n');
        console.log('📋 Error Details:');
        console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
        console.log(`Error Code:    ${error.code || 'N/A'}`);
        console.log(`Error Message: ${error.message}`);
        console.log('');
        
        // Provide specific solutions based on error
        console.log('🔧 Troubleshooting Steps:\n');
        
        if (error.code === 'ER_ACCESS_DENIED_ERROR' || error.message.includes('Access denied')) {
            console.log('❌ Authentication Failed - Possible Solutions:');
            console.log('');
            console.log('1. Verify the password is correct in your .env file:');
            console.log('   DB_PASSWORD=your_actual_password');
            console.log('');
            console.log('2. If using a remote database, check user permissions:');
            console.log('   - The user might not have access from your IP address');
            console.log('   - Contact your database administrator to grant access');
            console.log('   - Or update MySQL user to allow access from any IP:');
            console.log('     GRANT ALL PRIVILEGES ON Music_dept.* TO \'music_user\'@\'%\' IDENTIFIED BY \'password\';');
            console.log('');
            console.log('3. If the user doesn\'t exist, create it:');
            console.log('   CREATE USER \'music_user\'@\'%\' IDENTIFIED BY \'password\';');
            console.log('   GRANT ALL PRIVILEGES ON Music_dept.* TO \'music_user\'@\'%\';');
            console.log('   FLUSH PRIVILEGES;');
            
        } else if (error.code === 'ECONNREFUSED' || error.message.includes('ECONNREFUSED')) {
            console.log('❌ Connection Refused - Possible Solutions:');
            console.log('');
            console.log('1. Check if MySQL server is running:');
            console.log('   - For local: sudo service mysql start (Linux) or start MySQL service (Windows)');
            console.log('   - For remote: Check if the server is accessible');
            console.log('');
            console.log('2. Verify the host and port are correct:');
            console.log(`   DB_HOST=${process.env.DB_HOST || 'localhost'}`);
            console.log(`   DB_PORT=${process.env.DB_PORT || '3306'}`);
            console.log('');
            console.log('3. Check firewall settings if using remote database');
            
        } else if (error.code === 'ER_BAD_DB_ERROR' || error.message.includes('Unknown database')) {
            console.log('❌ Database Not Found - Possible Solutions:');
            console.log('');
            console.log('1. Create the database:');
            console.log('   CREATE DATABASE Music_dept;');
            console.log('');
            console.log('2. Or update DB_NAME in .env to match your database name');
            
        } else if (error.code === 'ETIMEDOUT' || error.message.includes('timeout')) {
            console.log('❌ Connection Timeout - Possible Solutions:');
            console.log('');
            console.log('1. Check network connectivity');
            console.log('2. Verify host and port are correct');
            console.log('3. Check firewall rules');
            console.log('4. Ensure MySQL server allows remote connections (if remote)');
            
        } else {
            console.log('❌ Unknown Error - General Solutions:');
            console.log('');
            console.log('1. Double-check all .env variables are correct');
            console.log('2. Ensure MySQL server is running');
            console.log('3. Verify database user has necessary permissions');
            console.log('4. Check MySQL error logs for more details');
        }
        
        console.log('');
        console.log('📝 Quick Check Commands:');
        console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
        console.log('1. Test MySQL connection from command line:');
        console.log('   mysql -h ' + (process.env.DB_HOST || 'localhost') + ' -u ' + (process.env.DB_USER || 'root') + ' -p');
        console.log('');
        console.log('2. Verify .env file exists and has correct values');
        console.log('3. Check MySQL user permissions:');
        console.log('   SHOW GRANTS FOR \'' + (process.env.DB_USER || 'root') + '\'@\'%\';');
    }
}

// Run the test
testConnection().catch(console.error);
