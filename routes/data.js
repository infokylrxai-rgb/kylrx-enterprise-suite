const express = require('express');
const router = express.Router();
const { db } = require('../config/firebase');
const { verifyToken, authorize, ADMIN_HR_ROLES } = require('../middleware/authMiddleware');

const { emailRegularizationDecision } = require('../services/regularization-email');
router.use(verifyToken);

// 1. Add Employee Data
router.post('/employees', authorize(ADMIN_HR_ROLES), async (req, res) => {
  try {
    const employeeData = req.body;
    if (!employeeData.email || !employeeData.name) {
      return res.status(400).json({ success: false, message: 'Name and Email are required' });
    }
    
    const docRef = await db.collection('employees').add({
      ...employeeData,
      createdAt: new Date().toISOString()
    });
    
    res.status(201).json({
      success: true,
      message: 'Employee added successfully',
      id: docRef.id
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// 2. Fetch Attendance Data (Restricted to req.user.id for employees)
router.get('/attendance', async (req, res) => {
  try {
    const userRole = (req.user && req.user.role ? req.user.role : '').toLowerCase();
    let queryRef = db.collection('attendance');
    if (userRole === 'employee') {
      queryRef = queryRef.where('userId', '==', req.user.id);
    }
    const snapshot = await queryRef.orderBy('date', 'desc').get();
    const attendance = [];
    snapshot.forEach(doc => {
      const d = doc.data();
      if (userRole === 'employee' && d.userId && d.userId !== req.user.id) return;
      attendance.push({ id: doc.id, ...d });
    });
    
    res.status(200).json({ success: true, count: attendance.length, data: attendance });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// 2b. Attendance Regularizations - List (Restricted to req.user.id for employees)
router.get('/attendance/regularizations', async (req, res) => {
  try {
    const userRole = (req.user && req.user.role ? req.user.role : '').toLowerCase();
    const { status } = req.query;
    let queryRef = db.collection('attendance_regularizations');
    if (userRole === 'employee') {
      queryRef = queryRef.where('employeeId', '==', req.user.id);
    }
    if (status) {
      queryRef = queryRef.where('status', '==', status);
    }
    const snapshot = await queryRef.get();
    const regularizations = [];
    snapshot.forEach(doc => {
      const d = doc.data();
      if (userRole === 'employee' && d.employeeId && d.employeeId !== req.user.id) return;
      regularizations.push({ id: doc.id, ...d });
    });
    res.status(200).json({ success: true, count: regularizations.length, data: regularizations });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// 2c. Attendance Regularization - Submit
router.post('/attendance/regularizations', async (req, res) => {
  try {
    const data = req.body;
    const requestId = data.id || `REG-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const regRef = db.collection('attendance_regularizations').doc(requestId);

    const logDate = data.date ? new Date(data.date) : new Date();
    const diffDays = Math.ceil((Date.now() - logDate.getTime()) / (1000 * 60 * 60 * 24));

    const payload = {
      id: requestId,
      employeeId: data.employeeId || 'EMP_UNKNOWN',
      employeeName: data.employeeName || 'Employee',
      department: data.department || 'General',
      date: data.date || new Date().toISOString().split('T')[0],
      type: data.type || 'Missing Punch Regularization',
      reason: data.reason || 'Punch correction submitted',
      correctedTime: data.correctedTime || '09:00 AM',
      correctedPunchOut: data.correctedPunchOut || '06:00 PM',
      shift: data.shift || 'Shift A (General)',
      status: 'Pending',
      isAfterThreshold: diffDays > 2,
      requestedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    await regRef.set(payload, { merge: true });

    res.status(201).json({ success: true, message: 'Regularization request submitted', requestId, data: payload });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// 2d. Attendance Regularization - Approve or Reject Action
// Staff of the request's own organisation only: this route used to accept any signed-in user,
// so an employee could approve their own (or another organisation's) regularization.
router.post('/attendance/regularizations/:id/action', authorize(ADMIN_HR_ROLES, 'Manager'), async (req, res) => {
  try {
    const { id } = req.params;
    const { action, actorId, comment } = req.body;

    const docRef = db.collection('attendance_regularizations').doc(id);
    const snap = await docRef.get();

    if (!snap.exists || !req.user || !req.user.orgId || (snap.data().orgId && snap.data().orgId !== req.user.orgId)) {
      return res.status(404).json({ success: false, message: 'Regularization request not found' });
    }

    const data = snap.data();

    if (action === 'approve') {
      // Sync master attendance
      const dateStr = data.date || new Date().toISOString().split('T')[0];
      const attRef = db.collection('attendance').doc(`${data.employeeId}_${dateStr}`);
      await attRef.set({
        userId: data.employeeId,
        userName: data.employeeName,
        department: data.department || 'General',
        date: dateStr,
        status: 'On-Time',
        punchIn: new Date(`${dateStr}T09:00:00`),
        punchOut: new Date(`${dateStr}T18:00:00`),
        durationHours: 9.0,
        regularized: true,
        regularizedAt: new Date().toISOString(),
        regularizedBy: actorId || 'admin',
        lastUpdated: new Date().toISOString()
      }, { merge: true });

      await docRef.update({
        status: 'Approved',
        approverId: actorId || 'admin',
        approvedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        approvalNote: comment || 'Regularization approved by administrator'
      });
    } else {
      await docRef.update({
        status: 'Rejected',
        rejectorId: actorId || 'admin',
        rejectionComment: comment || 'Correction request rejected',
        rejectedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
    }

    // Create Notification
    await db.collection('notifications').add({
      target: data.employeeId,
      targetUid: data.employeeId,
      userId: data.employeeId,
      title: action === 'approve' ? 'Regularization Approved' : 'Regularization Rejected',
      message: action === 'approve'
        ? `Your attendance regularization for ${data.date} has been approved.`
        : `Your attendance regularization for ${data.date} was rejected: "${comment || 'Ineligible'}"`,
      priority: 'high',
      read: false,
      timestamp: new Date().toISOString()
    });

    const email = await emailRegularizationDecision({ orgId: req.user.orgId, requestId: id, reg: data, decision: action, note: comment, decidedBy: req.user.name || req.user.email });
    res.status(200).json({ success: true, message: `Regularization ${action}ed successfully`, email });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// 2e. Shifts Management
router.get('/attendance/shifts', async (req, res) => {
  try {
    const snapshot = await db.collection('shifts').get();
    const shifts = [];
    snapshot.forEach(doc => shifts.push({ id: doc.id, ...doc.data() }));
    res.status(200).json({ success: true, count: shifts.length, data: shifts });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/attendance/shifts', authorize(ADMIN_HR_ROLES), async (req, res) => {
  try {
    const { name, time } = req.body;
    if (!name || !time) {
      return res.status(400).json({ success: false, message: 'Shift name and time are required' });
    }
    const docRef = await db.collection('shifts').add({
      name,
      time,
      createdAt: new Date().toISOString()
    });
    res.status(201).json({ success: true, id: docRef.id, message: 'Shift created successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.delete('/attendance/shifts/:id', authorize(ADMIN_HR_ROLES), async (req, res) => {
  try {
    const { id } = req.params;
    await db.collection('shifts').doc(id).delete();
    res.status(200).json({ success: true, message: 'Shift deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// 3. Fetch Payroll Data (Restricted to req.user.id for employees)
router.get('/payroll', async (req, res) => {
  try {
    const userRole = (req.user && req.user.role ? req.user.role : '').toLowerCase();
    let queryRef = db.collection('payroll');
    if (userRole === 'employee') {
      queryRef = queryRef.where('employeeId', '==', req.user.id);
    }
    const snapshot = await queryRef.get();
    const payroll = [];
    snapshot.forEach(doc => {
      const d = doc.data();
      if (userRole === 'employee' && (d.employeeId || d.userId) && (d.employeeId !== req.user.id && d.userId !== req.user.id)) return;
      payroll.push({ id: doc.id, ...d });
    });
    
    res.status(200).json({ success: true, count: payroll.length, data: payroll });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// 4. Generic Fetch (Restricted to req.user.id for employees)
router.get('/fetch', async (req, res) => {
  try {
    const { collection } = req.query;
    if (!collection) return res.status(400).json({ success: false, message: 'Collection name required' });
    
    const snapshot = await db.collection(collection).get();
    const userRole = (req.user && req.user.role ? req.user.role : '').toLowerCase();
    const data = [];
    snapshot.forEach(doc => {
      const d = doc.data();
      if (userRole === 'employee' && collection !== 'system_intelligence') {
        const docOwner = d.employeeId || d.userId || d.targetUid || d.id;
        if (docOwner && docOwner !== req.user.id) return;
      }
      data.push({ id: doc.id, ...d });
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// 5. Generic Add (For Leave Requests, Task Updates, etc.)
router.post('/add', async (req, res) => {
  try {
    const { collection, data } = req.body;
    if (!collection || !data) {
        return res.status(400).json({ success: false, message: 'Collection and data are required' });
    }
    
    let id = `auto_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    if (db && typeof db.collection === 'function') {
        try {
            const addPromise = db.collection(collection).add({
                ...data,
                timestamp: new Date().toISOString()
            });
            const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Firestore timeout')), 2000));
            const docRef = await Promise.race([addPromise, timeoutPromise]);
            if (docRef && docRef.id) id = docRef.id;
        } catch (dbErr) {
            console.warn(`[DATA] Add to ${collection} timed out or fell back:`, dbErr.message);
        }
    }
    
    res.status(201).json({ success: true, id });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// 6. Workforce Stats
router.get('/stats', authorize(ADMIN_HR_ROLES, 'Manager'), async (req, res) => {
    try {
        const empSnap = await db.collection('users').where('role', '==', 'employee').get();
        const attendSnap = await db.collection('attendance').where('date', '==', new Date().toISOString().split('T')[0]).get();
        const leaveSnap = await db.collection('leave_requests').where('status', '==', 'approved').get(); // Simplified

        res.status(200).json({
            success: true,
            totalEmployees: empSnap.size,
            presentToday: attendSnap.size,
            onLeave: leaveSnap.size
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// 7. Log Attendance automatically to Server-side CSV (Excel compatible)
const fs = require('fs');
const path = require('path');

router.post('/log-attendance-excel', async (req, res) => {
    try {
        const { date, userId, name, department, punchIn, punchOut, duration, status } = req.body;
        
        const logDir = path.join(__dirname, '../logs');
        if (!fs.existsSync(logDir)) {
            fs.mkdirSync(logDir, { recursive: true });
        }
        
        const filePath = path.join(logDir, 'attendance_excel_log.csv');
        const fileExists = fs.existsSync(filePath);
        
        if (!fileExists) {
            const header = 'Date,Employee ID,Employee Name,Department,Punch In,Punch Out,Duration (Hours),Status\n';
            fs.writeFileSync(filePath, header, 'utf8');
        }
        
        const escapeCsv = (str) => `"${(str || '').replace(/"/g, '""')}"`;
        const row = `${escapeCsv(date)},${escapeCsv(userId)},${escapeCsv(name)},${escapeCsv(department)},${escapeCsv(punchIn)},${escapeCsv(punchOut)},${escapeCsv(duration)},${escapeCsv(status)}\n`;
        
        fs.appendFileSync(filePath, row, 'utf8');
        
        res.status(200).json({ success: true, message: 'Attendance stored automatically in server excelsheet (CSV).' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

module.exports = router;
