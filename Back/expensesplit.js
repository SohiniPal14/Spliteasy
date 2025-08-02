const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const ExpenseSplit = sequelize.define('ExpenseSplit', {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true
    },
    expenseId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: 'expenses',
        key: 'id'
      }
    },
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: 'users',
        key: 'id'
      }
    },
    amount: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: false
    }
  }, {
    tableName: 'expense_splits',
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ['expenseId', 'userId']
      }
    ]
  });

  return ExpenseSplit;
};