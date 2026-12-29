import { IsString, Length, Matches } from "class-validator";

export class ResetPasswordDto {
    @IsString({ message: "Mật khẩu mới phải là chuỗi ký tự" })
    @Length(8, 128, { message: "Mật khẩu phải có độ dài từ 8 đến 128 ký tự" })
    @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/, {
        message: "Mật khẩu phải chứa ít nhất 1 chữ hoa, 1 chữ thường và 1 chữ số"
    })
    newPassword: string;
}
