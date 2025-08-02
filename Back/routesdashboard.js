const express = require('express');
const { Group, User, Expense, Payment, GroupMember, ExpenseSplit, sequelize } = require('./database');
const auth = require('./middlewareauth');
const { errorResponse, successResponse, getDateRange } = require('./utilshelpers');
const { Op } = require('sequelize');

const router = express.Router();

// @route   GET /api/dashboard
// @desc    Get dashboard overview
// @access  Private
router.get('/', auth, async (req, res) => {
    try {
        const { period = 'month' } = req.query;
        const { startDate, endDate } = getDateRange(period);

        // Get user's groups with balances
        const userGroups = await Group.findAll({
            include: [{
                association: 'members',
                where: { id: req.user.id },
                attributes: ['id', 'name'],
                through: { attributes: ['balance', 'role'] }
            }],
            where: { isActive: true },
            order: [['updatedAt', 'DESC']],
            limit: 5
        });

        // Calculate total balance across all groups
        const totalBalance = userGroups.reduce((sum, group) => {
            const userMember = group.members[0];
            return sum + (userMember ? userMember.GroupMember.balance : 0);
        }, 0);

        // Get recent expenses
        const recentExpenses = await Expense.findAll({
            where: {
                [Op.or]: [
                    { paidBy: req.user.id },
                    { '$splitMembers.id$': req.user.id }
                ],
                createdAt: { [Op.between]: [startDate, endDate] }
            },
            include: [
                {
                    association: 'payer',
                    attributes: ['id', 'name', 'email']
                },
                {
                    association: 'group',
                    attributes: ['id', 'name']
                },
                {
                    association: 'splitMembers',
                    attributes: ['id'],
                    through: { attributes: ['amount'] }
                }
            ],
            order: [['createdAt', 'DESC']],
            limit: 10
        });

        // Get recent payments
        const recentPayments = await Payment.findAll({
            where: {
                [Op.or]: [
                    { fromUserId: req.user.id },
                    { toUserId: req.user.id }
                ],
                createdAt: { [Op.between]: [startDate, endDate] }
            },
            include: [
                {
                    association: 'fromUser',
                    attributes: ['id', 'name', 'email']
                },
                {
                    association: 'toUser',
                    attributes: ['id', 'name', 'email']
                },
                {
                    association: 'group',
                    attributes: ['id', 'name']
                }
            ],
            order: [['createdAt', 'DESC']],
            limit: 5
        });

        // Calculate statistics
        const stats = await getDashboardStatistics(req.user.id, startDate, endDate);

        // Get spending by category
        const categorySpending = await getCategorySpending(req.user.id, startDate, endDate);

        // Get monthly spending trend
        const spendingTrend = await getSpendingTrend(req.user.id);

        // Format response
        const dashboard = {
            overview: {
                totalBalance: parseFloat(totalBalance.toFixed(2)),
                groupCount: userGroups.length,
                ...stats
            },
            groups: userGroups.map(group => ({
                id: group.id,
                name: group.name,
                balance: group.members[0].GroupMember.balance,
                role: group.members[0].GroupMember.role,
                totalExpenses: group.totalExpenses,
                currency: group.currency
            })),
            recentActivity: {
                expenses: recentExpenses.map(expense => {
                    const userSplit = expense.splitMembers.find(member => member.id === req.user.id);
                    return {
                        id: expense.id,
                        type: 'expense',
                        description: expense.description,
                        amount: expense.amount,
                        userAmount: userSplit ? userSplit.ExpenseSplit.amount : 0,
                        date: expense.createdAt,
                        group: expense.group,
                        payer: expense.payer,
                        category: expense.category,
                        isUserPayer: expense.paidBy === req.user.id
                    };
                }),
                payments: recentPayments.map(payment => ({
                    id: payment.id,
                    type: 'payment',
                    description: payment.description,
                    amount: payment.amount,
                    date: payment.createdAt,
                    group: payment.group,
                    fromUser: payment.fromUser,
                    toUser: payment.toUser,
                    method: payment.method,
                    status: payment.status,
                    isSentByUser: payment.fromUserId === req.user.id
                }))
            },
            analytics: {
                categorySpending,
                spendingTrend
            }
        };

        successResponse(res, { dashboard });

    } catch (error) {
        console.error('Get dashboard error:', error);
        errorResponse(res, 500, 'Server error while fetching dashboard');
    }
});

// @route   GET /api/dashboard/analytics
// @desc    Get detailed analytics
// @access  Private
router.get('/analytics', auth, async (req, res) => {
    try {
        const { period = 'month', groupId } = req.query;
        const { startDate, endDate } = getDateRange(period);

        // Build base where clause
        let whereClause = {
            [Op.or]: [
                { paidBy: req.user.id },
                { '$splitMembers.id$': req.user.id }
            ],
            createdAt: { [Op.between]: [startDate, endDate] }
        };

        if (groupId) {
            whereClause.groupId = groupId;
            
            // Verify user is a member
            const groupMember = await GroupMember.findOne({
                where: { userId: req.user.id, groupId }
            });
            
            if (!groupMember) {
                return errorResponse(res, 403, 'Access denied');
            }
        }

        // Get spending by category
        const categoryAnalytics = await Expense.findAll({
            attributes: [
                'category',
                [sequelize.fn('SUM', sequelize.col('Expense.amount')), 'totalPaid'],
                [sequelize.fn('COUNT', sequelize.col('Expense.id')), 'expenseCount']
            ],
            where: { 
                paidBy: req.user.id,
                ...(groupId && { groupId }),
                createdAt: { [Op.between]: [startDate, endDate] }
            },
            group: ['category'],
            raw: true
        });

        // Get spending by user (for group analytics)
        let userSpending = [];
        if (groupId) {
            userSpending = await Expense.findAll({
                attributes: [
                    [sequelize.col('payer.name'), 'userName'],
                    [sequelize.fn('SUM', sequelize.col('Expense.amount')), 'totalPaid'],
                    [sequelize.fn('COUNT', sequelize.col('Expense.id')), 'expenseCount']
                ],
                where: { 
                    groupId,
                    createdAt: { [Op.between]: [startDate, endDate] }
                },
                include: [{
                    association: 'payer',
                    attributes: []
                }],
                group: ['paidBy', 'payer.name'],
                raw: true
            });
        }

        // Get daily spending trend
        const dailySpending = await Expense.findAll({
            attributes: [
                [sequelize.fn('DATE', sequelize.col('createdAt')), 'date'],
                [sequelize.fn('SUM', sequelize.col('amount')), 'totalAmount'],
                [sequelize.fn('COUNT', sequelize.col('id')), 'expenseCount']
            ],
            where: {
                paidBy: req.user.id,
                ...(groupId && { groupId }),
                createdAt: { [Op.between]: [startDate, endDate] }
            },
            group: [sequelize.fn('DATE', sequelize.col('createdAt'))],
            order: [[sequelize.fn('DATE', sequelize.col('createdAt')), 'ASC']],
            raw: true
        });

        // Get payment analytics
        const paymentAnalytics = await Payment.findAll({
            attributes: [
                [sequelize.fn('SUM', sequelize.literal('CASE WHEN fromUserId = ? THEN amount ELSE 0 END')), 'totalSent'],
                [sequelize.fn('SUM', sequelize.literal('CASE WHEN toUserId = ? THEN amount ELSE 0 END')), 'totalReceived'],
                [sequelize.fn('COUNT', sequelize.literal('CASE WHEN fromUserId = ? THEN 1 END')), 'paymentsSent'],
                [sequelize.fn('COUNT', sequelize.literal('CASE WHEN toUserId = ? THEN 1 END')), 'paymentsReceived']
            ],
            where: {
                [Op.or]: [
                    { fromUserId: req.user.id },
                    { toUserId: req.user.id }
                ],
                ...(groupId && { groupId }),
                status: 'completed',
                createdAt: { [Op.between]: [startDate, endDate] }
            },
            replacements: [req.user.id, req.user.id, req.user.id, req.user.id],
            raw: true
        });

        const analytics = {
            categoryBreakdown: categoryAnalytics.map(item => ({
                category: item.category,
                totalPaid: parseFloat(item.totalPaid || 0),
                expenseCount: parseInt(item.expenseCount || 0)
            })),
            userSpending: userSpending.map(item => ({
                userName: item.userName,
                totalPaid: parseFloat(item.totalPaid || 0),
                expenseCount: parseInt(item.expenseCount || 0)
            })),
            dailyTrend: dailySpending.map(item => ({
                date: item.date,
                totalAmount: parseFloat(item.totalAmount || 0),
                expenseCount: parseInt(item.expenseCount || 0)
            })),
            payments: {
                totalSent: parseFloat(paymentAnalytics[0]?.totalSent || 0),
                totalReceived: parseFloat(paymentAnalytics[0]?.totalReceived || 0),
                paymentsSent: parseInt(paymentAnalytics[0]?.paymentsSent || 0),
                paymentsReceived: parseInt(paymentAnalytics[0]?.paymentsReceived || 0)
            }
        };

        successResponse(res, { analytics });

    } catch (error) {
        console.error('Get analytics error:', error);
        errorResponse(res, 500, 'Server error while fetching analytics');
    }
});

// @route   GET /api/dashboard/balances
// @desc    Get balance summary across all groups
// @access  Private
router.get('/balances', auth, async (req, res) => {
    try {
        // Get all groups with user's balance
        const groupBalances = await Group.findAll({
            include: [{
                association: 'members',
                where: { id: req.user.id },
                attributes: ['id'],
                through: { attributes: ['balance'] }
            }],
            where: { isActive: true },
            attributes: ['id', 'name', 'currency', 'totalExpenses'],
            order: [['updatedAt', 'DESC']]
        });

        // Calculate totals
        let totalOwed = 0;
        let totalOwing = 0;
        
        const balances = groupBalances.map(group => {
            const balance = group.members[0].GroupMember.balance;
            
            if (balance > 0) {
                totalOwed += balance;
            } else {
                totalOwing += Math.abs(balance);
            }
            
            return {
                groupId: group.id,
                groupName: group.name,
                currency: group.currency,
                balance: parseFloat(balance.toFixed(2)),
                totalExpenses: group.totalExpenses
            };
        });

        // Get users who owe money to current user
        const creditors = await getCreditorDebtorSummary(req.user.id, 'creditor');
        
        // Get users current user owes money to
        const debtors = await getCreditorDebtorSummary(req.user.id, 'debtor');

        const summary = {
            totalBalance: parseFloat((totalOwed - totalOwing).toFixed(2)),
            totalOwed: parseFloat(totalOwed.toFixed(2)),
            totalOwing: parseFloat(totalOwing.toFixed(2)),
            groupCount: groupBalances.length,
            groupBalances: balances,
            creditors, // People who owe you
            debtors    // People you owe
        };

        successResponse(res, { balances: summary });

    } catch (error) {
        console.error('Get balances error:', error);
        errorResponse(res, 500, 'Server error while fetching balances');
    }
});

// Helper function to get dashboard statistics
async function getDashboardStatistics(userId, startDate, endDate) {
    const totalPaid = await Expense.sum('amount', {
        where: { 
            paidBy: userId,
            createdAt: { [Op.between]: [startDate, endDate] }
        }
    }) || 0;

    const totalOwed = await ExpenseSplit.sum('amount', {
        where: { userId },
        include: [{
            association: 'expense',
            where: { createdAt: { [Op.between]: [startDate, endDate] } },
            attributes: []
        }]
    }) || 0;

    const expenseCount = await Expense.count({
        where: {
            [Op.or]: [
                { paidBy: userId },
                { '$splitMembers.id$': userId }
            ],
            createdAt: { [Op.between]: [startDate, endDate] }
        },
        include: [{
            association: 'splitMembers',
            attributes: [],
            required: false
        }]
    });

    const paymentsSent = await Payment.sum('amount', {
        where: { 
            fromUserId: userId,
            status: 'completed',
            createdAt: { [Op.between]: [startDate, endDate] }
        }
    }) || 0;

    const paymentsReceived = await Payment.sum('amount', {
        where: { 
            toUserId: userId,
            status: 'completed',
            createdAt: { [Op.between]: [startDate, endDate] }
        }
    }) || 0;

    return {
        totalPaid: parseFloat(totalPaid.toFixed(2)),
        totalOwed: parseFloat(totalOwed.toFixed(2)),
        netSpending: parseFloat((totalPaid - totalOwed).toFixed(2)),
        expenseCount,
        paymentsSent: parseFloat(paymentsSent.toFixed(2)),
        paymentsReceived: parseFloat(paymentsReceived.toFixed(2))
    };
}

// Helper function to get category spending
async function getCategorySpending(userId, startDate, endDate) {
    const categoryData = await Expense.findAll({
        attributes: [
            'category',
            [sequelize.fn('SUM', sequelize.col('amount')), 'total']
        ],
        where: { 
            paidBy: userId,
            createdAt: { [Op.between]: [startDate, endDate] }
        },
        group: ['category'],
        raw: true
    });

    return categoryData.map(item => ({
        category: item.category,
        amount: parseFloat(item.total || 0)
    }));
}

// Helper function to get spending trend
async function getSpendingTrend(userId) {
    const monthlyData = await Expense.findAll({
        attributes: [
            [sequelize.fn('DATE_FORMAT', sequelize.col('createdAt'), '%Y-%m'), 'month'],
            [sequelize.fn('SUM', sequelize.col('amount')), 'total']
        ],
        where: { 
            paidBy: userId,
            createdAt: { [Op.gte]: new Date(Date.now() - 6 * 30 * 24 * 60 * 60 * 1000) }
        },
        group: [sequelize.fn('DATE_FORMAT', sequelize.col('createdAt'), '%Y-%m')],
        order: [[sequelize.fn('DATE_FORMAT', sequelize.col('createdAt'), '%Y-%m'), 'ASC']],
        raw: true
    });

    return monthlyData.map(item => ({
        month: item.month,
        amount: parseFloat(item.total || 0)
    }));
}

// Helper function to get creditor/debtor summary
async function getCreditorDebtorSummary(userId, type) {
    const isCreditor = type === 'creditor';
    
    // This is a complex query that would need to be built based on your specific balance calculation logic
    // For now, returning a simplified version
    const query = `
        SELECT 
            u.id,
            u.name,
            u.email,
            u.avatar,
            g.id as groupId,
            g.name as groupName,
            gm.balance
        FROM users u
        JOIN group_members gm ON u.id = gm.userId
        JOIN groups g ON gm.groupId = g.id
        JOIN group_members user_gm ON g.id = user_gm.groupId
        WHERE user_gm.userId = ? 
        AND gm.userId != ?
        AND ${isCreditor ? 'gm.balance < 0' : 'gm.balance > 0'}
        AND g.isActive = true
        ORDER BY ABS(gm.balance) DESC
    `;

    const results = await sequelize.query(query, {
        replacements: [userId, userId],
        type: sequelize.QueryTypes.SELECT
    });

    return results.map(item => ({
        userId: item.id,
        userName: item.name,
        userEmail: item.email,
        userAvatar: item.avatar,
        groupId: item.groupId,
        groupName: item.groupName,
        amount: Math.abs(parseFloat(item.balance))
    }));
}
