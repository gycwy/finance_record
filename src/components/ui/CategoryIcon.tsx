import React from 'react';
import {
  ArrowLeftRight,
  Gamepad2,
  GraduationCap,
  Home,
  RotateCcw,
  ShoppingBag,
  ShoppingCart,
  Tag,
  TrainFront,
  Utensils,
  Wallet,
} from 'lucide-react';

interface CategoryIconProps {
  iconName: string;
  className?: string;
}

export const CategoryIcon: React.FC<CategoryIconProps> = ({
  iconName,
  className = 'w-4 h-4',
}) => {
  switch (iconName) {
    case 'Utensils':
      return <Utensils className={className} />;
    case 'ShoppingCart':
      return <ShoppingCart className={className} />;
    case 'ShoppingBag':
      return <ShoppingBag className={className} />;
    case 'TrainFront':
      return <TrainFront className={className} />;
    case 'Gamepad2':
      return <Gamepad2 className={className} />;
    case 'GraduationCap':
      return <GraduationCap className={className} />;
    case 'Home':
      return <Home className={className} />;
    case 'RotateCcw':
      return <RotateCcw className={className} />;
    case 'Wallet':
      return <Wallet className={className} />;
    case 'ArrowLeftRight':
      return <ArrowLeftRight className={className} />;
    default:
      return <Tag className={className} />;
  }
};
