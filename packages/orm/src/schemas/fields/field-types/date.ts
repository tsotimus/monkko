import { BaseField } from "../../types";

export interface DateFieldProps extends BaseField {
    default?: Date;
}

export interface DateField extends DateFieldProps {
    type: "date";
}

export const createDateField = <const T extends DateFieldProps>(props: T) => {
    return {
        ...props,
        type: 'date' as const,
    }
}