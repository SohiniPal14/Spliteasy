const { Sequelize } = require('sequelize');
const config = require('../config/database');

const env = process.env.NODE_ENV || 'development';
const dbConfig = config[env];

const sequelize = new Sequelize(
  dbConfig.database,
  dbConfig.username,
  dbConfig.password,
  {
    host: dbConfig.host,
    port: dbConfig.port,
    dialect: dbConfig.dialect,
    logging: dbConfig.logging,
    pool: dbConfig.pool
  }
);

// Import models
const User = require('./User')(sequelize);
const Group = require('./Group')(sequelize);
const Expense = require('./Expense')(sequelize);
const Payment = require('./Payment')(sequelize);
const GroupMember = require('./GroupMember')(sequelize);
const ExpenseSplit = require('./ExpenseSplit')(sequelize);

// Define associations
User.belongsToMany(Group, { 
  through: GroupMember, 
  foreignKey: 'userId',
  as: 'groups'
});

Group.belongsToMany(User, { 
  through: GroupMember, 
  foreignKey: 'groupId',
  as: 'members'
});

Group.belongsTo(User, { 
  foreignKey: 'createdBy',
  as: 'creator'
});

User.hasMany(Group, { 
  foreignKey: 'createdBy',
  as: 'createdGroups'
});

Expense.belongsTo(Group, { 
  foreignKey: 'groupId',
  as: 'group'
});

Expense.belongsTo(User, { 
  foreignKey: 'paidBy',
  as: 'payer'
});

Group.hasMany(Expense, { 
  foreignKey: 'groupId',
  as: 'expenses'
});

User.hasMany(Expense, { 
  foreignKey: 'paidBy',
  as: 'paidExpenses'
});

Expense.belongsToMany(User, { 
  through: ExpenseSplit, 
  foreignKey: 'expenseId',
  as: 'splitMembers'
});

User.belongsToMany(Expense, { 
  through: ExpenseSplit, 
  foreignKey: 'userId',
  as: 'sharedExpenses'
});

Payment.belongsTo(User, { 
  foreignKey: 'fromUserId',
  as: 'fromUser'
});

Payment.belongsTo(User, { 
  foreignKey: 'toUserId',
  as: 'toUser'
});

Payment.belongsTo(Group, { 
  foreignKey: 'groupId',
  as: 'group'
});

User.hasMany(Payment, { 
  foreignKey: 'fromUserId',
  as: 'sentPayments'
});

User.hasMany(Payment, { 
  foreignKey: 'toUserId',
  as: 'receivedPayments'
});

Group.hasMany(Payment, { 
  foreignKey: 'groupId',
  as: 'payments'
});

module.exports = {
  sequelize,
  User,
  Group,
  Expense,
  Payment,
  GroupMember,
  ExpenseSplit
};